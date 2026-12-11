#!/usr/bin/env python3
"""自媒体工作台的口播音频 worker：本机 ChatTTS，常驻进程，按段落合成。

为什么是常驻进程：ChatTTS 加载模型要 2–20 秒。工作台的用法是「一段一段点着听」，
每次点击都重新起进程会把等待时间翻倍，所以这里一次加载、反复推理。

协议：stdin 一行一个 JSON 请求，stdout 一行一个 JSON 回复（其余输出全部改道 stderr）。

请求
  {"id":"p1","text":"他怎么能这样。","out":"/abs/xxx.wav","seed":13}
  {"cmd":"ping"}
  {"cmd":"quit"}

回复
  {"event":"ready","sr":24000}                     启动完成
  {"id":"p1","path":"/abs/xxx.wav","dur":4.68}      合成完成
  {"id":"p1","error":"..."}                         失败（进程继续服务）
  {"pong":true}

预处理逻辑（clean / parse_chunks / split_segments）与 podcast-dm-voice 的
tts_sections.py 保持一致——那套是听感调过的，不要随手改：
  [pause: 0.4s]  转成精确静音
  [laugh]        保留，ChatTTS 原生笑声
  [uv_break] / [lbreak]  保留，原生停顿
  其余 tag     丢弃
段尾不留静音：段落之间的停顿由工作台按段落元数据补，这样改停顿不用重跑推理。
"""
import argparse
import json
import os
import re
import sys
import traceback

# 协议走真正的 stdout；第三方库（含 tqdm）的 print 全部改道 stderr，别污染协议
PROTO = sys.stdout
sys.stdout = sys.stderr

SR = 24000
CN_NUM = "零一二三四五六七八九"

TAG_RE = re.compile(r"\[\s*/?\s*([a-zA-Z\-]+)(?:\s*:\s*([^\]]*))?\]")


def num_to_cn(n: int) -> str:
    if n < 10:
        return CN_NUM[n]
    if n < 20:
        return "十" + (CN_NUM[n % 10] if n % 10 else "")
    if n < 100:
        return CN_NUM[n // 10] + "十" + (CN_NUM[n % 10] if n % 10 else "")
    if n < 1000:
        s = CN_NUM[n // 100] + "百"
        r = n % 100
        if r == 0:
            return s
        return s + ("零" + CN_NUM[r] if r < 10 else num_to_cn(r))
    return str(n)


def clean(text: str) -> str:
    """ChatTTS 不认全角问号感叹号（会吞字），数字要读中文，引号括号会被念出来。"""
    text = re.sub(r"[？！]", "。", text)
    text = text.replace("……", "，").replace("——", "，").replace("—", "，")
    text = text.replace("：", "，")
    text = text.replace('"', "").replace("“", "").replace("”", "")
    text = text.replace("'", "").replace("‘", "").replace("’", "")
    text = text.replace("「", "").replace("」", "")
    text = re.sub(r"\d+", lambda m: num_to_cn(int(m.group())), text)
    text = re.sub(r"[\r\n]+", "", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"[\s]*([，。、；])[\s]*", r"\1", text)
    text = re.sub(r"[，、；]{2,}", "，", text)
    text = re.sub(r"。{2,}", "。", text)
    text = re.sub(r"[ \t\u3000]+", "", text)
    return text.strip(" ，、；")


def split_segments(text: str, min_len: int = 18, max_len: int = 90):
    """按标点切成 18–90 字一段：单段太长 ChatTTS 断句会怪。"""
    text = text.replace("\n", "。")
    text = re.sub(r"。{2,}", "。", text)
    parts = re.split(r"(?<=[。；，])", text)
    segs, buf = [], ""
    for p in parts:
        p = p.lstrip("。，、； ")
        if not p:
            continue
        if len(buf) + len(p) <= max_len:
            buf += p
            if len(buf) >= min_len and p.endswith("。"):
                segs.append(buf.strip())
                buf = ""
        else:
            if buf:
                segs.append(buf.strip())
            buf = p
    if buf:
        segs.append(buf.strip())
    out = []
    for s in segs:
        s = s.strip().lstrip("。，、； ").rstrip("，、； ")
        if s:
            out.append(s if s.endswith("。") else s + "。")
    return out or [text.strip()]


def parse_chunks(text: str):
    """-> [(文本, 该块之后的静音秒数)]"""
    chunks, buf, pos, pending = [], "", 0, 0.0
    for m in TAG_RE.finditer(text):
        buf += text[pos:m.start()]
        pos = m.end()
        name = m.group(1).lower()
        val = (m.group(2) or "").strip()
        if name == "pause":
            vm = re.search(r"([\d.]+)", val)
            secs = float(vm.group(1)) if vm else 0.45
            if buf.strip():
                chunks.append((buf, secs))
                buf, pending = "", 0.0
            else:
                pending = max(pending, secs)
        elif name == "laugh":
            buf += "[laugh]"
        elif name in ("uv_break", "lbreak"):
            buf += "[" + name + "]"
        # no-split / speed / 情绪类 tag：丢弃
    buf += text[pos:]  # 最后一个 tag 之后的正文，千万别漏
    if buf.strip():
        chunks.append((buf, pending))
    return [(t, p) for t, p in chunks if t.strip()]


def build_plan(text: str, gap: float):
    """-> [(要送进模型的句子, 这句之后的静音秒数)]；最后一句之后一律 0。"""
    plan = []
    for txt, pause in parse_chunks(text):
        segs = split_segments(clean(txt))
        if not segs:
            continue
        for i, seg in enumerate(segs):
            # 同一块内切开的句子首尾相接；块尾用显式的 pause（没写就用 gap）
            plan.append([seg, pause if i == len(segs) - 1 else 0.0])
        if plan:
            plan[-1][1] = pause if pause > 0 else gap
    if plan:
        plan[-1][1] = 0.0  # 段尾不留静音：段间停顿归工作台管
    return [(seg, pause) for seg, pause in plan]


def send(obj):
    PROTO.write(json.dumps(obj, ensure_ascii=False) + "\n")
    PROTO.flush()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=13)
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--model-dir", default=os.path.expanduser("~/tts-local"))
    ap.add_argument("--gap", type=float, default=0.45)
    args = ap.parse_args()

    os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")
    # ChatTTS 把权重放在「当前工作目录/asset」，固定到缓存目录，否则换目录就重新校验
    os.makedirs(args.model_dir, exist_ok=True)
    os.chdir(args.model_dir)

    import numpy as np
    import torch
    from scipy.io import wavfile

    try:
        torch.set_num_threads(max(1, args.threads))
    except Exception:
        pass

    import ChatTTS

    chat = ChatTTS.Chat()
    chat.load(compile=False, device="cpu")

    def speaker(seed):
        torch.manual_seed(int(seed))
        spk = chat.sample_random_speaker()
        return ChatTTS.Chat.InferCodeParams(spk_emb=spk, temperature=0.3, top_P=0.7, top_K=20)

    cache = {}
    send({"event": "ready", "sr": SR, "seed": args.seed})

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception as err:
            send({"error": "请求不是合法 JSON：%s" % err})
            continue

        cmd = req.get("cmd")
        if cmd == "quit":
            break
        if cmd == "ping":
            send({"pong": True})
            continue

        rid = req.get("id") or ""
        text = (req.get("text") or "").strip()
        out = req.get("out") or ""
        if not text:
            send({"id": rid, "error": "文字是空的"})
            continue
        if not out:
            send({"id": rid, "error": "没给输出路径"})
            continue

        try:
            seed = int(req.get("seed") or args.seed)
            if seed not in cache:
                cache[seed] = speaker(seed)
            params = cache[seed]

            plan = build_plan(text, float(req.get("gap") or args.gap))
            if not plan:
                send({"id": rid, "error": "这段里没有可朗读的文字"})
                continue

            pieces = []
            for seg, pause in plan:
                wavs = chat.infer([seg], params_infer_code=params, split_text=False)
                a = wavs[0]
                if not isinstance(a, np.ndarray):
                    a = np.array(a)
                a = a.astype(np.float32).flatten()
                pieces.append(a)
                if pause > 0:
                    pieces.append(np.zeros(int(pause * SR), dtype=np.float32))

            full = np.concatenate(pieces)
            peak = float(np.abs(full).max()) if full.size else 0.0
            if peak > 0:
                full = full / peak * 0.95

            os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
            tmp = out + ".tmp.wav"
            wavfile.write(tmp, SR, (full * 32767).astype(np.int16))
            os.replace(tmp, out)
            send({"id": rid, "path": out, "dur": round(len(full) / SR, 3), "chunks": len(plan)})
        except Exception as err:
            traceback.print_exc(file=sys.stderr)
            send({"id": rid, "error": "%s: %s" % (type(err).__name__, err)})


if __name__ == "__main__":
    main()

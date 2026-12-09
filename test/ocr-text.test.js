// 图片 OCR 的文字要能按版面宽度重排：接回硬换行，段落保留。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { joinOcrLines } from '../src/ocr-text.js'

test('中文按行断开的地方直接接回去，空行留成段落', () => {
  const raw = '性是人类的基本需求，\n可为什么旧时代被卖到窑子\n\n要以性服务为生\n'
  assert.equal(joinOcrLines(raw), '性是人类的基本需求，可为什么旧时代被卖到窑子\n\n要以性服务为生')
})

test('英文和数字断行处补一个空格，免得单词粘在一起', () => {
  assert.equal(joinOcrLines('The Accolade\nwas painted in 1901\nby Leighton'), 'The Accolade was painted in 1901 by Leighton')
  assert.equal(joinOcrLines('GitHub\n1 亿'), 'GitHub 1 亿')
})

test('空输入、多余空行、Windows 换行都不炸', () => {
  assert.equal(joinOcrLines(''), '')
  assert.equal(joinOcrLines(null), '')
  assert.equal(joinOcrLines('第一段\r\n第二行\r\n\r\n第三段\r\n'), '第一段第二行\n\n第三段')
  assert.equal(joinOcrLines('\n\n  \n\n'), '')
})

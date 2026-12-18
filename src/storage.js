// 存储根：由宿主传入，引擎自己不判断"我是谁家的"。
//
// DSH 传 ~/.dsh/anyaudio（老位置，老用户无感）；WorkBuddy 传自己的目录
// （%LOCALAPPDATA%\AnyAudio\workbuddy）。没有传入时退回 fork 的 anyaudioRoot()
// —— ANYAUDIO_HOME，其次设置页的"数据目录"(ui.home)，最后 ~/.dsh/anyaudio。
import { anyaudioRoot } from './audio/home.js'
import { join } from 'node:path'

let root = null

export function setStorageRoot(dir) {
  const next = typeof dir === 'string' ? dir.trim() : ''
  root = next || null
}

export function storageRoot() {
  if (root) return root
  return anyaudioRoot()
}

export function storagePath(...segments) {
  return join(storageRoot(), ...segments)
}


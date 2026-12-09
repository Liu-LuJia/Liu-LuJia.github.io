---
title: 导出文件夹目录结构
description: Windows+macOS
date: 2026-12-09
category: 通用
tags:
  - 电脑操作
  - 文件
---
## Windows
1. 打开要导出目录的目标文件夹
2. 在顶部地址栏直接输入 `cmd`，回车，会直接在这个文件夹打开命令行
3. 输入命令，回车执行：
-  只导出文件夹层级（当前文件夹生成 `dir_tree.txt`）
```cmd
tree > dir_tree.txt
```
- 同时导出里面所有文件：
```cmd
tree /f > dir_tree.txt
```
- 使用 ASCII 字符绘制文件夹结构，方便跨平台查看：
```cmd
tree /a > dir_tree.txt
```
- 快捷复制到剪贴板（不生成文件，直接粘贴）
```cmd
tree | clip
```
- 导出完整路径列表（不含隐藏文件和系统文件）
```cmd
dir /s /b > list.txt
```
- 导出完整路径列表
```cmd
dir /a /s /b > list.txt
```
- 导出文件，不含文件夹
```cmd
dir /a:-d /s /b > list.txt
```

## macOS
#### 方法1：使用tree命令
打开终端，cd 到目标目录（访达把文件夹拖进终端自动填充路径） 
```shell
brew install tree 
```
若提示 `brew: command not found`，请先前往 [Homebrew 官网](https://brew.sh/zh-cn/?utm_source=chatgpt.com) 安装 Homebrew。
- 只输出文件夹： 
```shell
tree -d > tree.txt 
```
- 文件夹+全部文件(不显示隐藏文件)：
```shell
tree > tree.txt 
```
- 文件夹+全部文件
```shell
tree -a > tree.txt 
```
- 限制层数（只看2层）：
```shell
tree -L 2 > tree.txt 
```
#### 方法2：使用系统内置命令
- 列出目录路径
```bash
find . -type d
```
- 将目录路径列表保存至文本文件
```bash
find . -type d > dir_list.txt
```
- 直接复制到剪贴板：
```bash
tree | pbcopy
```

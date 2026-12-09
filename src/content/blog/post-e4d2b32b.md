---
title: 导出电脑系统文件结构
description: win+mac
date: 2026-12-09
category: 通用技能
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
- 纯文本字符：
```
tree /a > dir_tree.txt
```
- 快捷复制到剪贴板（不生成文件，直接粘贴）
```cmd
tree | clip
```
- 导出完整路径列表
```cmd
dir /s /b > list.txt
```
会输出每一个文件/文件夹完整绝对路径，一行一条，适合导入表格。
## Mac 
#### 方法1（需要安装tree）
打开终端，cd 到目标目录（访达把文件夹拖进终端自动填充路径） 
```
brew install tree 
```
- 只输出文件夹： 
```
tree -d > tree.txt 
```
- 文件夹+全部文件：
```
tree > tree.txt 
```
- 限制层数（只看2层）：
```
tree -L 2 > tree.txt 
```
#### 方法2：原生命令（简易目录）
```
find . -type d
```
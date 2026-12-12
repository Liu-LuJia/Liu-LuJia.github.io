---
title: Windows11下的Java环境配置
description: 外部教程推荐
date: 2026-12-09
category: 技术
tags:
  - 环境配置
  - Java
  - 转载
---
来源：[知乎 @W凯](https://www.oracle.com/java/technologies/downloads/)

如有侵权，请联系删除。

## 一、找到JDK官网进行下载安装
1、官方的网址[Download the Latest Java LTS Free](https://www.oracle.com/java/technologies/downloads/#jdk18-windows)

2、查看电脑是多少位的：win-设置-关于

3、进行对应的版本下载
![image.png](https://blog-api.liulujia.workers.dev/media/2e6efbf1-c47b-40b4-a7a7-d06a648096d2.png)

4、点击下载好的jdk-18_windows-x64_bin.exe文件

5、出现安装向导弹窗，点击下一步

6、选择相应的位置，建议放在除c盘以外的盘中，然后点击下一步

7、安装完成

## 二、检查是否配置成功
一般点击安装成功以后会自动给你电脑配置好，先按win+R打开命令窗口,输入cmd，回车后输入Java，显示以下内容这表明你自动配置成功了
![image.png](https://blog-api.liulujia.workers.dev/media/608785a4-85ab-4401-9b7e-4102e0670ea3.png)
再输入javac，这里是查看你的Java工具是否路径正确
![image.png](https://blog-api.liulujia.workers.dev/media/9ab26507-00f2-45fb-a107-38a87275b7e2.png)
输入Java -version
![image.png](https://blog-api.liulujia.workers.dev/media/8e606ad3-9d4f-42fc-a4db-9e460bb2c99a.png)
这样说明你的Java环境弄好了，这里的电脑是win11和jdk为18版本，点击安装自动配置省去了很多步骤。
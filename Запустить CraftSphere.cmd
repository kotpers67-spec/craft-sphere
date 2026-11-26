@echo off
chcp 65001 > nul
title CraftSphere - Minecraft Server Studio
echo Запуск десктопного приложения CraftSphere...
start "" "%~dp0release\CraftSphere-win32-x64\CraftSphere.exe"
exit

@echo off
chcp 65001 > nul
title CraftSphere — Headless Server Engine (Без GUI)
cd /d "%~dp0"
echo ======================================================================
echo  Запуск CraftSphere в режиме сервера без графической оболочки...
echo ======================================================================
node "%~dp0scripts\start-headless.mjs"
pause

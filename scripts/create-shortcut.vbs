Set oWS = WScript.CreateObject("WScript.Shell")
sDesktop = oWS.SpecialFolders("Desktop")
sLinkFile = sDesktop & "\CraftSphere.lnk"
Set oLink = oWS.CreateShortcut(sLinkFile)
oLink.TargetPath = "F:\Projects\craft-sphere\release\CraftSphere-win32-x64\CraftSphere.exe"
oLink.WorkingDirectory = "F:\Projects\craft-sphere\release\CraftSphere-win32-x64"
oLink.Description = "CraftSphere — Minecraft Server Studio"
oLink.IconLocation = "F:\Projects\craft-sphere\assets\icon.ico, 0"
oLink.Save
WScript.Echo "Shortcut updated with icon: " & sLinkFile

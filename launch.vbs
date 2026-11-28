' SONORA - launched sem janela de comando visivel.
' Uso: wscript.exe launch.vbs [desktop|web]
Option Explicit

Dim sh, fso, here, mode, log, exe, rc

Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

here = fso.GetParentFolderName(WScript.ScriptFullName)
If WScript.Arguments.Count > 0 Then
  mode = LCase(Trim(WScript.Arguments(0)))
Else
  mode = "desktop"
End If

' --- dependencias Python (console oculto, resultado descartado) ---
rc = sh.Run("python -c ""import yt_dlp, ytmusicapi""", 0, True)
If rc <> 0 Then
  sh.Run "python -m pip install -q -U yt-dlp ytmusicapi", 0, True
End If

If mode = "web" Then
  sh.CurrentDirectory = here
  sh.Run "python ytmusic.py 8788", 0, False
  sh.Run "python server.py 8787", 0, False
  WScript.Sleep 2500
  sh.Run "rundll32.exe url.dll,FileProtocolHandler http://localhost:8787", 1, False
  WScript.Quit 0
End If

' --- Electron (instalado uma vez, tambem oculto) ---
exe = here & "\desktop\node_modules\electron\dist\electron.exe"
If Not fso.FileExists(exe) Then
  sh.CurrentDirectory = here & "\desktop"
  sh.Run "cmd /c npm install --no-audit --no-fund", 0, True
  sh.Run "cmd /c npm install-scripts approve electron", 0, True
End If

sh.CurrentDirectory = here & "\desktop"
sh.Run """" & exe & """ .", 1, False

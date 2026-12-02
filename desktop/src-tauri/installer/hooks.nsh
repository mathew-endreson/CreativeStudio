; NSIS hooks for the CreativeStudio installer (bundle.windows.nsis.installerHooks). UTF-8 with BOM: the texts
; below are in English, French and Arabic.
; The app lays its workspace out on first run (Documents\CreativeStudio) and keeps its settings and job database
; in %LOCALAPPDATA%\com.bluxtech.studio\engine, so the installer itself only has to place the files.
;
; The welcome and finish pages in the customer's words. Tauri's template includes this file before it inserts
; the pages, so these defines are what MUI2 picks up; the strings are declared with the languages' numeric ids
; (English 1033, French 1036, Arabic 1025), which need no MUI_LANGUAGE before them. The header and side bitmaps
; and the installer icon come from tauri.conf.json (installer/make_installer_art.py, installer/make_icon.py).

LangString csWelcome 1033 "This wizard installs CreativeStudio on this computer.$\r$\n$\r$\nCreativeStudio turns talking-head footage into finished video ads on this PC: captions, hook / body / CTA transitions, your pictures in front of the speaker, rendered at broadcast loudness.$\r$\n$\r$\nClick Next to continue."
LangString csWelcome 1036 "Cet assistant installe CreativeStudio sur cet ordinateur.$\r$\n$\r$\nCreativeStudio transforme un tournage face caméra en publicités vidéo finies, sur ce PC : sous-titres, transitions hook / corps / CTA, vos images devant le présentateur, rendu au bon niveau sonore.$\r$\n$\r$\nCliquez sur Suivant pour continuer."
LangString csWelcome 1025 "هذا المعالج يثبّت CreativeStudio على هذا الجهاز.$\r$\n$\r$\nيحوّل CreativeStudio تصوير المتحدث إلى إعلانات فيديو جاهزة على هذا الجهاز: الترجمات، انتقالات المقدمة / الجسم / الدعوة للشراء، صورك أمام المتحدث، وتصدير بمستوى صوت مضبوط.$\r$\n$\r$\nاضغط التالي للمتابعة."
LangString csFinish 1033 "CreativeStudio is installed.$\r$\n$\r$\nOn the first start, sign in, then Setup fetches what the PC still needs once (the speech model and the renderer's browser)."
LangString csFinish 1036 "CreativeStudio est installé.$\r$\n$\r$\nAu premier démarrage, connectez-vous ; la configuration télécharge ensuite, une seule fois, ce qui manque encore au PC (le modèle de reconnaissance vocale et le navigateur de rendu)."
LangString csFinish 1025 "تم تثبيت CreativeStudio.$\r$\n$\r$\nعند أول تشغيل سجّل الدخول، ثم يجلب الإعداد مرة واحدة ما ينقص الجهاز (نموذج التعرف على الكلام ومتصفح العرض)."
LangString csRun 1033 "Start CreativeStudio now"
LangString csRun 1036 "Lancer CreativeStudio maintenant"
LangString csRun 1025 "تشغيل CreativeStudio الآن"
!define MUI_WELCOMEPAGE_TITLE "CreativeStudio"
!define MUI_WELCOMEPAGE_TEXT "$(csWelcome)"
!define MUI_FINISHPAGE_TITLE "CreativeStudio"
!define MUI_FINISHPAGE_TEXT "$(csFinish)"
!define MUI_FINISHPAGE_RUN_TEXT "$(csRun)"

; Before files are replaced (an upgrade, or the in-app updater running this installer with /UPDATE), nothing from
; the install folder may still be running: the shell (CreativeStudio.exe; bluxtech-studio.exe in builds before the
; rename) and the engine it starts from resources\ (python.exe, and node / ffmpeg children). The in-app updater
; stops the engine before it hands over; these hooks are the safety net for an upgrade started by hand while the
; app is open.

!macro _BLUX_STOP_RUNNING
  nsExec::ExecToLog 'taskkill /IM "CreativeStudio.exe" /F /T'
  Pop $0
  nsExec::ExecToLog 'taskkill /IM "bluxtech-studio.exe" /F /T'
  Pop $0
  nsExec::ExecToLog 'taskkill /IM "BluxTech Studio.exe" /F /T'
  Pop $0
  ; anything still running from the install folder (the engine's python, node, ffmpeg, a headless chrome)
  nsExec::ExecToLog 'powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith(\"$INSTDIR\", [System.StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue"'
  Pop $0
  Sleep 800
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro _BLUX_STOP_RUNNING
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Nothing to do: python, node, ffmpeg and HyperFrames ship under $INSTDIR\resources and need no registration.
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro _BLUX_STOP_RUNNING
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; The user's workspace (projects, renders) and the engine data are left in place on purpose.
!macroend

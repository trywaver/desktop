; Ajouts à l'installateur NSIS de Waver (electron-builder).
; Passage depuis l'ancien installateur maison (alpha.1 / alpha.2), installé au même endroit :
;   - son dossier resources\app passerait avant le nouveau app.asar : on le supprime ;
;   - sa clé de désinstallation « Rain » ferait un doublon dans Paramètres → Applications : on la retire.
!macro customInstall
  RMDir /r "$INSTDIR\resources\app"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Rain"

  ; Une mise à jour garde les raccourcis tels quels : un raccourci absent du menu Démarrer n'était jamais recréé. C'est
  ; par lui que Windows relie Waver à son icône dans la barre des tâches (voir src/main/taskbar.js).
  ${ifNot} ${FileExists} "$newStartMenuLink"
    CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
  ${endIf}
  ; Windows relit ses icônes (sinon l'ancienne peut rester affichée jusqu'à la prochaine session)
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
!macroend

; Désinstallation : les liens waver:// (clé écrite par Waver, src/main/links.js) sont retirés s'ils ouvrent bien ce Waver-ci,
; pas une version portable. Une mise à jour passe aussi par ici (ancienne version retirée) : on n'y touche pas.
!macro removeLinks SCHEME
  ReadRegStr $0 HKCU "Software\Classes\${SCHEME}\shell\open\command" ""
  StrCpy $1 '"$INSTDIR\'
  StrLen $2 $1
  StrCpy $0 $0 $2
  ${if} $0 == $1
    DeleteRegKey HKCU "Software\Classes\${SCHEME}"
  ${endIf}
!macroend
!macro customUnInstall
  ${ifNot} ${isUpdated}
    !insertmacro removeLinks "waver"
    !insertmacro removeLinks "rain"
  ${endIf}
!macroend

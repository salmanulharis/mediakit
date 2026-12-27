; A folder with portable.txt belongs to a portable MediaKit. Installing there would mix two copies.
!macro NSIS_HOOK_PREINSTALL
  ${If} ${FileExists} "$INSTDIR\portable.txt"
    MessageBox MB_ICONSTOP|MB_OK "This folder holds a portable copy of ${PRODUCTNAME}. Start setup again and choose another folder." /SD IDOK
    SetErrorLevel 3
    Quit
  ${EndIf}
!macroend

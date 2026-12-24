; What the Windows Setup does besides copying files (see config.cjs).

; The big NVIDIA files travel once. The picture engine gets them as a second name for the same file (no extra
; disk space), or as a copy where the disk cannot do that.
!macro atlasShare FROM TO FILE
  ${ifNot} ${FileExists} "$INSTDIR\resources\app\engines\${TO}\${FILE}"
    System::Call 'kernel32::CreateHardLinkW(w "$INSTDIR\resources\app\engines\${TO}\${FILE}", w "$INSTDIR\resources\app\engines\${FROM}\${FILE}", p 0) i .r0'
    ${if} $0 == 0
      CopyFiles /SILENT "$INSTDIR\resources\app\engines\${FROM}\${FILE}" "$INSTDIR\resources\app\engines\${TO}\${FILE}"
    ${endIf}
  ${endIf}
!macroend

!macro customInstall
  Push $0
  Push $1
  Push $2
  FindFirst $1 $2 "$INSTDIR\resources\app\engines\llama-*-cuda"
  FindClose $1
  StrCpy $1 $2
  FindFirst $0 $2 "$INSTDIR\resources\app\engines\sd-*-cuda"
  FindClose $0
  ${if} $1 != ""
  ${andIf} $2 != ""
    !insertmacro atlasShare "$1" "$2" "cublas64_12.dll"
    !insertmacro atlasShare "$1" "$2" "cublasLt64_12.dll"
    !insertmacro atlasShare "$1" "$2" "cudart64_12.dll"
  ${endIf}
  Pop $2
  Pop $1
  Pop $0
!macroend

; Removing Atlas also ends "start when I sign in". An update keeps it. The owner's models and chats always stay.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Atlas AI Command"
  ${endIf}
!macroend

; Inno Setup script for Spatial UNLEASH. Run by build_installer.ps1.
#define AppName "Spatial UNLEASH"
#define AppExe "Spatial UNLEASH.exe"

[Setup]
AppId={{7B1F4D0E-9C2A-4E57-A6D3-51A0E8C4B2F9}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=Vinny Powell
AppCopyright=Copyright (c) 2026 Vinny Powell
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#Out}
OutputBaseFilename=Spatial-UNLEASH-Setup-{#AppVersion}
SetupIconFile=..\branding\spatial-unleash.ico
UninstallDisplayIcon={app}\{#AppExe}
WizardStyle=modern
Compression=lzma2/normal
SolidCompression=yes
LZMAUseSeparateProcess=yes
LicenseFile=..\LICENSE.txt
VersionInfoVersion={#AppVersion}

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

[Files]
Source: "{#SrcDist}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "..\LICENSE.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\THIRD-PARTY-NOTICES.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\licences\*"; DestDir: "{app}\licences"; Flags: ignoreversion

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#AppExe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExe}"; Description: "Start {#AppName}"; Flags: nowait postinstall skipifsilent

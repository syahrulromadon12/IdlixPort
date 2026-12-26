#ifndef AppVersion
  #error AppVersion is required
#endif
#ifndef BundleDir
  #error BundleDir is required
#endif
#ifndef ArtifactDir
  #error ArtifactDir is required
#endif
#ifndef TargetArch
  #define TargetArch "x64"
#endif

[Setup]
AppId={{C100C891-1520-413C-84D3-D7DE35733D56}
AppName=IdlixPort
AppVersion={#AppVersion}
DefaultDirName={localappdata}\Programs\IdlixPort
DefaultGroupName=IdlixPort
PrivilegesRequired=lowest
ArchitecturesAllowed={#TargetArch}
ArchitecturesInstallIn64BitMode={#TargetArch}
OutputDir={#ArtifactDir}
OutputBaseFilename=IdlixPort-{#AppVersion}-windows-{#TargetArch}-setup
Compression=lzma2
SolidCompression=yes
CloseApplications=yes
RestartApplications=no
WizardStyle=modern

[Files]
Source: "{#BundleDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\IdlixPort"; Filename: "{app}\idlixport.exe"; WorkingDir: "{app}"

[Run]
Filename: "{app}\idlixport.exe"; Description: "Jalankan IdlixPort"; Flags: nowait postinstall skipifsilent

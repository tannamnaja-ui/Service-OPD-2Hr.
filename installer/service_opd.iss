; ตัวติดตั้ง Service OPD 2Hr. (Inno Setup 6) — สร้างด้วย installer\build.ps1
;   - ติดตั้งแบบ offline: มี Node.js runtime + node_modules มาในตัว ไม่ต้องใช้อินเทอร์เน็ต
;   - ถ้าเครื่องมี Node.js (v18 ขึ้นไป) อยู่แล้ว ข้ามการติดตั้ง Node.js แล้วใช้ตัวที่มีอยู่
;   - ถอนการติดตั้งเวอร์ชันเดิมให้อัตโนมัติก่อนติดตั้งใหม่ (ค่าการเชื่อมต่อใน C:\ProgramData\ServiceOPD2Hr ยังอยู่)
;   - เปิดโปรแกรมด้วย ServiceOPD2Hr.exe ไม่มีหน้าต่าง command prompt

#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif
#ifndef StageDir
  #define StageDir "..\build\stage"
#endif
#ifndef DistDir
  #define DistDir "..\dist"
#endif
#define MyAppId "DA546905-33B7-4B73-8C54-3B901FB9EA24"
#define MyAppName "Service OPD 2Hr."
; โปรแกรมใหม่ แยกจาก Service Hospital Indicators (AppId / โฟลเดอร์ข้อมูล / process ไม่ซ้ำกัน)
#define MyAppExe "ServiceOPD2Hr.exe"

[Setup]
AppId={{{#MyAppId}}
AppName={#MyAppName}
AppVersion={#AppVersion}
AppVerName={#MyAppName} {#AppVersion}
AppPublisher=งาน IM
AppComments=ระยะเวลาผู้รับบริการ OPD 2 ชม. / ER
VersionInfoVersion={#AppVersion}
VersionInfoDescription=ตัวติดตั้ง Service OPD 2Hr.
DefaultDirName={autopf}\Service OPD 2Hr
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputDir={#DistDir}
OutputBaseFilename=Service-OPD-2Hr
SetupIconFile=assets\opd2hr.ico
UninstallDisplayIcon={app}\{#MyAppExe}
UninstallDisplayName={#MyAppName}
Compression=lzma2/ultra64
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=admin
WizardStyle=modern
ShowLanguageDialog=no
CloseApplications=no
RestartApplications=no

[Languages]
Name: "thai"; MessagesFile: "compiler:Languages\Thai.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "สร้างไอคอนบนหน้าจอ (Desktop)"; GroupDescription: "ไอคอนเพิ่มเติม:"
Name: "startup"; Description: "เปิดโปรแกรมอัตโนมัติเมื่อเข้าสู่ระบบ Windows"; GroupDescription: "ไอคอนเพิ่มเติม:"; Flags: unchecked

[Dirs]
; ข้อมูล/ค่าการเชื่อมต่อ/log — ผู้ใช้ทุกคนเขียนได้ และไม่ลบตอนถอนการติดตั้ง
Name: "{commonappdata}\ServiceOPD2Hr"; Permissions: users-modify; Flags: uninsneveruninstall
Name: "{commonappdata}\ServiceOPD2Hr\logs"; Permissions: users-modify; Flags: uninsneveruninstall

[Files]
Source: "{#StageDir}\{#MyAppExe}"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\app\*"; DestDir: "{app}\app"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#StageDir}\runtime\*"; DestDir: "{app}\runtime"; Flags: ignoreversion recursesubdirs; Check: NeedNodeRuntime

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExe}"; Comment: "ระยะเวลาผู้รับบริการ OPD 2 ชม. / ER"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExe}"; Tasks: desktopicon
Name: "{commonstartup}\{#MyAppName}"; Filename: "{app}\{#MyAppExe}"; Tasks: startup

[Run]
Filename: "{app}\{#MyAppExe}"; Description: "เปิดโปรแกรม {#MyAppName}"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/F /T /IM {#MyAppExe}"; Flags: runhidden; RunOnceId: "KillLauncher"
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM opd2hr-node.exe"; Flags: runhidden; RunOnceId: "KillNode"

[UninstallDelete]
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\runtime"
Type: files; Name: "{app}\node-path.txt"

[Code]
const
  UninstKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{{#MyAppId}}_is1';
  MinNodeMajor = 18;

var
  SystemNode: String;     { node.exe ที่มีอยู่แล้วในเครื่อง ('' = ไม่มี / ใช้ไม่ได้) }
  SystemNodeVer: String;

function NodeMajor(const Ver: String): Integer;
var
  P: Integer;
begin
  P := Pos('.', Ver);
  if P > 0 then
    Result := StrToIntDef(Copy(Ver, 1, P - 1), 0)
  else
    Result := StrToIntDef(Ver, 0);
end;

function TryNode(const Path: String): Boolean;
var
  Ver: String;
begin
  Result := False;
  if (Path <> '') and FileExists(Path) and GetVersionNumbersString(Path, Ver) then
    if NodeMajor(Ver) >= MinNodeMajor then
    begin
      SystemNode := Path;
      SystemNodeVer := Ver;
      Result := True;
    end;
end;

procedure DetectSystemNode;
var
  Dir: String;
begin
  SystemNode := '';
  SystemNodeVer := '';
  if RegQueryStringValue(HKLM64, 'SOFTWARE\Node.js', 'InstallPath', Dir) then
    if TryNode(AddBackslash(Dir) + 'node.exe') then Exit;
  if RegQueryStringValue(HKLM, 'SOFTWARE\Node.js', 'InstallPath', Dir) then
    if TryNode(AddBackslash(Dir) + 'node.exe') then Exit;
  if TryNode(ExpandConstant('{commonpf64}\nodejs\node.exe')) then Exit;
  TryNode(ExpandConstant('{commonpf32}\nodejs\node.exe'));
end;

function InitializeSetup(): Boolean;
begin
  DetectSystemNode;
  Result := True;
end;

{ ติดตั้ง Node.js ในตัวโปรแกรม เฉพาะเมื่อเครื่องยังไม่มี Node.js ที่ใช้ได้ }
function NeedNodeRuntime(): Boolean;
begin
  Result := SystemNode = '';
end;

function GetUninstallString(): String;
var
  S: String;
begin
  S := '';
  if not RegQueryStringValue(HKLM64, UninstKey, 'UninstallString', S) then
    if not RegQueryStringValue(HKLM32, UninstKey, 'UninstallString', S) then
      if not RegQueryStringValue(HKCU, UninstKey, 'UninstallString', S) then
        S := '';
  Result := S;
end;

function IsUninstallerPresent(): Boolean;
begin
  Result := GetUninstallString() <> '';
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo,
  MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
var
  S: String;
begin
  S := MemoDirInfo + NewLine + NewLine;
  S := S + 'สิ่งที่จะติดตั้ง (ไม่ต้องใช้อินเทอร์เน็ต):' + NewLine;
  S := S + Space + 'โปรแกรม Service OPD 2Hr. + ไลบรารีที่ใช้ (express, mysql2, pg, crypto-js)' + NewLine;
  if SystemNode <> '' then
    S := S + Space + 'Node.js: พบในเครื่องแล้ว v' + SystemNodeVer + ' — ข้ามการติดตั้ง' + NewLine
  else
    S := S + Space + 'Node.js: ติดตั้งในโฟลเดอร์โปรแกรม (ไม่กระทบโปรแกรมอื่น)' + NewLine;
  if IsUninstallerPresent() then
    S := S + Space + 'พบเวอร์ชันเดิม — จะถอนการติดตั้งให้อัตโนมัติก่อน (ค่าการเชื่อมต่อเดิมยังอยู่)' + NewLine;
  if MemoTasksInfo <> '' then
    S := S + NewLine + MemoTasksInfo;
  Result := S;
end;

procedure KillRunning();
var
  Code: Integer;
begin
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /T /IM {#MyAppExe}', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM opd2hr-node.exe', '', SW_HIDE, ewWaitUntilTerminated, Code);
end;

{ ปิดโปรแกรมที่เปิดอยู่ + ถอนการติดตั้งเวอร์ชันเดิม ก่อนเริ่มคัดลอกไฟล์ }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Uninst: String;
  Code: Integer;
begin
  Result := '';
  KillRunning();
  Uninst := RemoveQuotes(GetUninstallString());
  if (Uninst <> '') and FileExists(Uninst) then
  begin
    WizardForm.PreparingLabel.Caption := 'กำลังถอนการติดตั้งเวอร์ชันเดิม...';
    if not Exec(Uninst, '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART', '', SW_HIDE, ewWaitUntilTerminated, Code) then
      Log('ถอนการติดตั้งเวอร์ชันเดิมไม่สำเร็จ: ' + SysErrorMessage(Code));
    Sleep(1500);
  end;
  { ไฟล์ที่ค้างจากเวอร์ชันเดิม }
  DelTree(ExpandConstant('{app}\app'), True, True, True);
  DelTree(ExpandConstant('{app}\runtime'), True, True, True);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
  begin
    { บอกตัวเปิดโปรแกรมว่าใช้ Node.js ตัวไหน (เมื่อข้ามการติดตั้ง Node.js) }
    if SystemNode <> '' then
      SaveStringToFile(ExpandConstant('{app}\node-path.txt'), SystemNode, False)
    else
      DeleteFile(ExpandConstant('{app}\node-path.txt'));
  end;
end;

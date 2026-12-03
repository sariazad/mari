; مرئي — مثبّت Windows (Inno Setup 6). كل شيء داخل الحزمة: Node.js، كود مرئي ومكتباته، ffmpeg/ffprobe،
; Shaka Packager، وWinSW للخدمة — التثبيت لا يحتاج إنترنت. يُبنى من packaging/windows/build.ps1.
;
; تثبيت صامت (مثال):
;   mari-setup.exe /VERYSILENT /SUPPRESSMSGBOXES /DATADIR="D:\Mari" /PORT=80 /PUBLICURL="http://mari.ksu.edu.sa" /ADMIN=admin@ksu.edu.sa
;   مع HTTPS:  /PFX="C:\certs\mari.pfx" /PFXPASS=secret /PORT=443

#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif
#ifndef NumVersion
  #define NumVersion "1.0.0"
#endif
#ifndef StageDir
  #define StageDir "stage"
#endif
#ifndef OutDir
  #define OutDir "..\..\release"
#endif

[Setup]
AppId={{6C1F4B8E-3A52-4E0B-9D7A-5A1E3F0C7B21}
AppName=Mari
AppVerName=Mari {#AppVersion}
AppVersion={#AppVersion}
AppPublisher=King Saud University
VersionInfoVersion={#NumVersion}
DefaultDirName={autopf}\Mari
DefaultGroupName=Mari
DisableProgramGroupPage=yes
OutputDir={#OutDir}
OutputBaseFilename=mari-{#AppVersion}-windows-x64-setup
Compression=lzma2/max
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=admin
MinVersion=10.0.17763
WizardStyle=modern
UninstallDisplayName=Mari ({#AppVersion})
SetupLogging=yes
CloseApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
#if FileExists(AddBackslash(CompilerPath) + "Languages\Arabic.isl")
Name: "arabic"; MessagesFile: "compiler:Languages\Arabic.isl"
#endif

[CustomMessages]
english.DataTitle=Data folder
english.DataDesc=Where Mar'i keeps its database, settings, logs and backups.
english.DataSub=Choose a fast local disk (SSD). Videos can later be moved to NFS storage from Settings → Storage.
english.NetTitle=Network and administrator
english.NetDesc=How users will reach Mar'i.
english.NetSub=Leave the address empty to use this server's name.
english.Port=Port (80 for HTTP, 443 for HTTPS):
english.Url=Public address (optional, e.g. https://mari.ksu.edu.sa):
english.Admin=Administrator email:
english.TlsTitle=HTTPS certificate (optional)
english.TlsDesc=Choose the university certificate (.pfx) to serve Mar'i over HTTPS. Leave empty for HTTP.
english.TlsFile=Certificate file (.pfx):
english.PassTitle=Certificate password
english.PassDesc=The password of the .pfx file.
english.Pass=Password:
english.Configuring=Configuring Mar'i (service, firewall, NFS client, backups)...
english.Failed=Mar'i was installed but could not be started. Details are in:
english.Done=Mar'i is ready.
english.OpenSite=Open Mar'i in the browser
english.AdminRequired=Please enter the administrator email.
#if FileExists(AddBackslash(CompilerPath) + "Languages\Arabic.isl")
arabic.DataTitle=مجلد البيانات
arabic.DataDesc=هنا يحفظ مرئي قاعدة البيانات والإعدادات والسجلات والنسخ الاحتياطية.
arabic.DataSub=اختر قرصاً محلياً سريعاً (SSD). يمكن نقل الفيديوهات لاحقاً لتخزين NFS من الإعدادات ← التخزين.
arabic.NetTitle=الشبكة والمدير
arabic.NetDesc=كيف سيصل المستخدمون إلى مرئي.
arabic.NetSub=اترك العنوان فارغاً لاستخدام اسم هذا الخادم.
arabic.Port=المنفذ (80 لـ HTTP، و443 لـ HTTPS):
arabic.Url=العنوان العام (اختياري، مثل https://mari.ksu.edu.sa):
arabic.Admin=بريد مدير النظام:
arabic.TlsTitle=شهادة HTTPS (اختياري)
arabic.TlsDesc=اختر شهادة الجامعة (.pfx) ليعمل مرئي عبر HTTPS. اتركه فارغاً لـ HTTP.
arabic.TlsFile=ملف الشهادة (.pfx):
arabic.PassTitle=كلمة مرور الشهادة
arabic.PassDesc=كلمة مرور ملف .pfx.
arabic.Pass=كلمة المرور:
arabic.Configuring=جارٍ إعداد مرئي (الخدمة، الجدار الناري، Client for NFS، النسخ الاحتياطي)...
arabic.Failed=ثُبّت مرئي لكن تعذّر تشغيله. التفاصيل في:
arabic.Done=مرئي جاهز.
arabic.OpenSite=فتح مرئي في المتصفح
arabic.AdminRequired=أدخل بريد مدير النظام.
#endif

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Registry]
Root: HKLM; Subkey: "Software\Mari"; ValueType: string; ValueName: "DataDir"; ValueData: "{code:GetDataDir}"; Flags: uninsdeletekey

[Icons]
Name: "{autoprograms}\Mari"; Filename: "{code:GetUrl}"
Name: "{autoprograms}\Mari command line"; Filename: "{cmd}"; Parameters: "/k cd /d ""{app}"" && mari.cmd"

[Run]
Filename: "{code:GetUrl}"; Description: "{cm:OpenSite}"; Flags: shellexec postinstall skipifsilent nowait unchecked

[UninstallRun]
Filename: "{app}\node\node.exe"; Parameters: """{app}\setup\setup.mjs"" uninstall --app ""{app}"""; Flags: runhidden waituntilterminated; RunOnceId: "MariUninstall"

[Code]
var
  DataPage: TInputDirWizardPage;
  NetPage: TInputQueryWizardPage;
  TlsPage: TInputFileWizardPage;
  PassPage: TInputQueryWizardPage;
  Upgrade: Boolean;
  PrevData: String;

function ParamOr(Name, Default: String): String;
begin
  Result := ExpandConstant('{param:' + Name + '|' + Default + '}');
end;

procedure InitializeWizard;
begin
  if not RegQueryStringValue(HKLM, 'Software\Mari', 'DataDir', PrevData) then
    PrevData := '';
  Upgrade := (PrevData <> '') and FileExists(AddBackslash(PrevData) + 'mari.env');

  DataPage := CreateInputDirPage(wpSelectDir, CustomMessage('DataTitle'), CustomMessage('DataDesc'), CustomMessage('DataSub'), False, '');
  DataPage.Add('');
  if PrevData <> '' then DataPage.Values[0] := PrevData
  else DataPage.Values[0] := ParamOr('DATADIR', ExpandConstant('{commonappdata}\Mari'));

  NetPage := CreateInputQueryPage(DataPage.ID, CustomMessage('NetTitle'), CustomMessage('NetDesc'), CustomMessage('NetSub'));
  NetPage.Add(CustomMessage('Port'), False);
  NetPage.Add(CustomMessage('Url'), False);
  NetPage.Add(CustomMessage('Admin'), False);
  NetPage.Values[0] := ParamOr('PORT', '');
  NetPage.Values[1] := ParamOr('PUBLICURL', '');
  NetPage.Values[2] := ParamOr('ADMIN', '');

  TlsPage := CreateInputFilePage(NetPage.ID, CustomMessage('TlsTitle'), CustomMessage('TlsDesc'), '');
  TlsPage.Add(CustomMessage('TlsFile'), 'PFX (*.pfx;*.p12)|*.pfx;*.p12|All files|*.*', '.pfx');
  TlsPage.Values[0] := ParamOr('PFX', '');

  PassPage := CreateInputQueryPage(TlsPage.ID, CustomMessage('PassTitle'), CustomMessage('PassDesc'), '');
  PassPage.Add(CustomMessage('Pass'), True);
  PassPage.Values[0] := ParamOr('PFXPASS', '');
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := False;
  if Upgrade and ((PageID = DataPage.ID) or (PageID = NetPage.ID) or (PageID = TlsPage.ID) or (PageID = PassPage.ID)) then Result := True;
  if (PageID = PassPage.ID) and (Trim(TlsPage.Values[0]) = '') then Result := True;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if (CurPageID = NetPage.ID) and (Trim(NetPage.Values[2]) = '') then
  begin
    MsgBox(CustomMessage('AdminRequired'), mbError, MB_OK);
    Result := False;
  end;
end;

function GetDataDir(Param: String): String;
begin
  Result := DataPage.Values[0];
end;

function GetUrl(Param: String): String;
var
  Port, Url: String;
begin
  Url := Trim(NetPage.Values[1]);
  if Url = '' then
  begin
    Port := Trim(NetPage.Values[0]);
    if Trim(TlsPage.Values[0]) <> '' then
    begin
      if (Port = '') or (Port = '443') then Url := 'https://localhost' else Url := 'https://localhost:' + Port;
    end else begin
      if (Port = '') or (Port = '80') then Url := 'http://localhost' else Url := 'http://localhost:' + Port;
    end;
  end;
  Result := Url;
end;

// إيقاف الخدمة قبل استبدال الملفات عند الترقية
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  Result := '';
  if FileExists(ExpandConstant('{app}\mari-service.exe')) then
    Exec(ExpandConstant('{app}\mari-service.exe'), 'stop', '', SW_HIDE, ewWaitUntilTerminated, Code);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Args, Log, Summary: String;
  Code: Integer;
  Text: AnsiString;
begin
  if CurStep <> ssPostInstall then Exit;
  WizardForm.StatusLabel.Caption := CustomMessage('Configuring');
  Log := AddBackslash(GetDataDir('')) + 'install.log';
  ForceDirectories(GetDataDir(''));
  Args := AddQuotes(ExpandConstant('{app}\setup\setup.mjs')) + ' install --app ' + AddQuotes(ExpandConstant('{app}')) + ' --data ' + AddQuotes(GetDataDir(''));
  if not Upgrade then
  begin
    if Trim(NetPage.Values[0]) <> '' then Args := Args + ' --port ' + Trim(NetPage.Values[0]);
    if Trim(NetPage.Values[1]) <> '' then Args := Args + ' --public-url ' + AddQuotes(Trim(NetPage.Values[1]));
    if Trim(NetPage.Values[2]) <> '' then Args := Args + ' --admin ' + AddQuotes(Trim(NetPage.Values[2]));
    if Trim(TlsPage.Values[0]) <> '' then Args := Args + ' --pfx ' + AddQuotes(Trim(TlsPage.Values[0])) + ' --pfx-pass ' + AddQuotes(PassPage.Values[0]);
  end;
  if ExpandConstant('{param:NONFS|0}') = '1' then Args := Args + ' --no-nfs';
  Exec(ExpandConstant('{cmd}'), '/c "' + AddQuotes(ExpandConstant('{app}\node\node.exe')) + ' ' + Args + ' > ' + AddQuotes(Log) + ' 2>&1"', '', SW_HIDE, ewWaitUntilTerminated, Code);
  if Code <> 0 then
  begin
    SuppressibleMsgBox(CustomMessage('Failed') + #13#10 + Log, mbError, MB_OK, IDOK);
    Exit;
  end;
  Summary := AddBackslash(GetDataDir('')) + 'install-summary.txt';
  if (not WizardSilent) and LoadStringFromFile(Summary, Text) then
    MsgBox(CustomMessage('Done') + #13#10#13#10 + String(Text), mbInformation, MB_OK);
end;

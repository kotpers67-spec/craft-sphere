; CraftSphere Custom Studio Installer (Inno Setup 6)
; Design based on craftsphere-installer-v2.html (860x560, #111110 / #0D0D0C / #E57231 Ember)

#define MyAppName "CraftSphere"
#define MyAppVersion "1.4.0"
#define MyAppPublisher "CraftSphere Team"
#define MyAppURL "https://github.com/craftsphere/craft-sphere"
#define MyAppExeName "CraftSphere.exe"
#define SourceDir "F:\Projects\craft-sphere-rust\release\CraftSphere-win32-x64"
#define RootDir "F:\Projects\craft-sphere-rust"

[Setup]
AppId={{8B1A2C3D-4E5F-6A7B-8C9D-0E1F2A3B4C5D}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputDir={#RootDir}\release
OutputBaseFilename=CraftSphere-Setup-1.4.0
SetupIconFile={#RootDir}\assets\icon.ico
Compression=lzma2/fast
SolidCompression=no
WizardStyle=modern dark
WizardResizable=no
DisableWelcomePage=no
CloseApplications=yes
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=admin
PrivilegesRequiredOverridesAllowed=dialog

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Создать ярлык CraftSphere на рабочем столе"; GroupDescription: "Ярлыки и запуск:"
Name: "install_radmin"; Description: "Установить Radmin VPN (базовый VPN без регистрации для LAN)"; GroupDescription: "Сетевые компоненты:"

[Files]
Source: "{#RootDir}\assets\wizard-hero.bmp"; Flags: dontcopy
Source: "{#RootDir}\assets\wizard-topbar.bmp"; Flags: dontcopy
Source: "{#RootDir}\assets\wizard-sidebar-logo.bmp"; Flags: dontcopy
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#RootDir}\assets\bin\playit.exe"; DestDir: "{app}\resources\app\assets\bin"; Flags: ignoreversion
Source: "{#RootDir}\assets\bin\playit.exe"; DestDir: "{app}\assets\bin"; Flags: ignoreversion
Source: "{#RootDir}\assets\installers\RadminVPN.exe"; DestDir: "{app}\installers"; Flags: ignoreversion; Tasks: install_radmin

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\assets\icon.ico"
Name: "{group}\{cm:UninstallProgram,{#MyAppName}}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\assets\icon.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\installers\RadminVPN.exe"; Parameters: "/VERYSILENT /NORESTART"; StatusMsg: "Установка базового Radmin VPN..."; Flags: waituntilterminated; Tasks: install_radmin
Filename: "powershell.exe"; Parameters: "-NoProfile -WindowStyle Hidden -Command ""Remove-Item 'C:\Users\Public\Desktop\Radmin VPN.lnk', ""$env:USERPROFILE\Desktop\Radmin VPN.lnk"" -Force -ErrorAction SilentlyContinue"""; Flags: runhidden waituntilterminated; Tasks: install_radmin
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent

[Code]
function DwmSetWindowAttribute(hwnd: HWND; dwAttribute: DWORD; var pvAttribute: DWORD; cbAttribute: DWORD): Longint;
  external 'DwmSetWindowAttribute@dwmapi.dll stdcall';

{ Цвета из craftsphere-installer-v2.html (формат BGR: $00BBGGRR) }
const
  COL_WIN_BG     = $00101111; { #111110 }
  COL_SIDEBAR_BG = $000C0D0D; { #0D0D0C }
  COL_SURFACE_1  = $00131516; { #161513 }
  COL_SURFACE_2  = $00181B1C; { #1C1B18 }
  COL_BORDER     = $0024272A; { subtle border }
  COL_EMBER      = $003172E5; { #E57231 }
  COL_MOSS       = $0075AF4C; { #4CAF75 }
  COL_TEXT_PRI   = $00E8EFF4; { #F4EFE8 }
  COL_TEXT_SEC   = $0095A0A8; { #A8A095 }
  COL_TEXT_MUT   = $005E676E; { #6E675E }

var
  TopBarPanel, TopSepPanel, SideBarPanel, SideSepPanel, FooterSepPanel: TPanel;
  TopLogoImg, SideLogoImg, HeroImg: TBitmapImage;
  TopTitleLbl, TopSubLbl, SideBrandLbl, SideVerLbl, FooterNoteLbl: TNewStaticText;
  StepBadges: array[1..4] of TPanel;
  StepBadgeLbls: array[1..4] of TNewStaticText;
  StepTitles: array[1..4] of TNewStaticText;
  StepDescs: array[1..4] of TNewStaticText;
  StepLines: array[1..3] of TPanel;
  SpecTitle1, SpecVal1, SpecTitle2, SpecVal2, SpecTitle3, SpecVal3: TNewStaticText;
  Card1Panel, Card2Panel, Card3Panel: TPanel;

procedure CreateBentoCard(ParentCtrl: TWinControl; LeftPos, TopPos, WidthVal, HeightVal: Integer; TitleText, BodyText: String; AccentColor: TColor; var OutPanel: TPanel);
var
  AccentBar: TPanel;
  T, B: TNewStaticText;
begin
  OutPanel := TPanel.Create(WizardForm);
  OutPanel.Parent := ParentCtrl;
  OutPanel.SetBounds(LeftPos, TopPos, WidthVal, HeightVal);
  OutPanel.Color := COL_SURFACE_2;
  OutPanel.BevelOuter := bvNone;
  OutPanel.BorderStyle := bsSingle;
  OutPanel.ParentBackground := False;

  AccentBar := TPanel.Create(WizardForm);
  AccentBar.Parent := OutPanel;
  AccentBar.SetBounds(0, 0, WidthVal, 3);
  AccentBar.Color := AccentColor;
  AccentBar.BevelOuter := bvNone;
  AccentBar.ParentBackground := False;

  T := TNewStaticText.Create(WizardForm);
  T.Parent := OutPanel;
  T.Left := 14;
  T.Top := 14;
  T.Width := WidthVal - 28;
  T.Font.Name := 'Segoe UI Semibold';
  T.Font.Size := 10;
  T.Font.Color := COL_TEXT_PRI;
  T.Caption := TitleText;

  B := TNewStaticText.Create(WizardForm);
  B.Parent := OutPanel;
  B.Left := 14;
  B.Top := 38;
  B.Width := WidthVal - 28;
  B.Height := HeightVal - 48;
  B.WordWrap := True;
  B.Font.Name := 'Segoe UI';
  B.Font.Size := 8;
  B.Font.Color := COL_TEXT_SEC;
  B.Caption := BodyText;
end;

procedure CreateStepperItem(Idx: Integer; TopPos: Integer; TitleText, DescText: String);
begin
  StepBadges[Idx] := TPanel.Create(WizardForm);
  StepBadges[Idx].Parent := SideBarPanel;
  StepBadges[Idx].SetBounds(18, TopPos, 24, 24);
  StepBadges[Idx].Color := COL_SURFACE_1;
  StepBadges[Idx].BevelOuter := bvNone;
  StepBadges[Idx].ParentBackground := False;

  StepBadgeLbls[Idx] := TNewStaticText.Create(WizardForm);
  StepBadgeLbls[Idx].Parent := StepBadges[Idx];
  StepBadgeLbls[Idx].SetBounds(0, 4, 24, 18);
  StepBadgeLbls[Idx].AutoSize := False;
  StepBadgeLbls[Idx].Font.Name := 'Consolas';
  StepBadgeLbls[Idx].Font.Size := 9;
  StepBadgeLbls[Idx].Font.Style := [fsBold];
  StepBadgeLbls[Idx].Font.Color := COL_TEXT_MUT;
  StepBadgeLbls[Idx].Caption := ' ' + IntToStr(Idx);

  StepTitles[Idx] := TNewStaticText.Create(WizardForm);
  StepTitles[Idx].Parent := SideBarPanel;
  StepTitles[Idx].Left := 52;
  StepTitles[Idx].Top := TopPos - 1;
  StepTitles[Idx].Font.Name := 'Segoe UI Semibold';
  StepTitles[Idx].Font.Size := 9;
  StepTitles[Idx].Font.Color := COL_TEXT_MUT;
  StepTitles[Idx].Caption := TitleText;

  StepDescs[Idx] := TNewStaticText.Create(WizardForm);
  StepDescs[Idx].Parent := SideBarPanel;
  StepDescs[Idx].Left := 52;
  StepDescs[Idx].Top := TopPos + 16;
  StepDescs[Idx].Font.Name := 'Segoe UI';
  StepDescs[Idx].Font.Size := 8;
  StepDescs[Idx].Font.Color := COL_TEXT_MUT;
  StepDescs[Idx].Caption := DescText;

  { Линия строго между кружками: без перекрытия! }
  if Idx < 4 then
  begin
    StepLines[Idx] := TPanel.Create(WizardForm);
    StepLines[Idx].Parent := SideBarPanel;
    StepLines[Idx].SetBounds(29, TopPos + 29, 2, 22);
    StepLines[Idx].Color := COL_BORDER;
    StepLines[Idx].BevelOuter := bvNone;
    StepLines[Idx].ParentBackground := False;
  end;
end;

procedure UpdateStepper(ActiveStep: Integer);
var
  i: Integer;
begin
  for i := 1 to 4 do
  begin
    if i < ActiveStep then
    begin
      StepBadges[i].Color := $00263A2B;
      StepBadgeLbls[i].Font.Color := COL_MOSS;
      StepBadgeLbls[i].Caption := ' ✓';
      StepTitles[i].Font.Color := $00C8D8CD;
      StepDescs[i].Font.Color := $00717D6B;
      if i < 4 then StepLines[i].Color := COL_MOSS;
    end
    else if i = ActiveStep then
    begin
      StepBadges[i].Color := COL_EMBER;
      StepBadgeLbls[i].Font.Color := $00060B13;
      StepBadgeLbls[i].Caption := ' ' + IntToStr(i);
      StepTitles[i].Font.Color := COL_TEXT_PRI;
      StepDescs[i].Font.Color := COL_TEXT_SEC;
      if i < 4 then StepLines[i].Color := COL_BORDER;
    end
    else
    begin
      StepBadges[i].Color := COL_SURFACE_1;
      StepBadgeLbls[i].Font.Color := COL_TEXT_MUT;
      StepBadgeLbls[i].Caption := ' ' + IntToStr(i);
      StepTitles[i].Font.Color := COL_TEXT_MUT;
      StepDescs[i].Font.Color := COL_TEXT_MUT;
      if i < 4 then StepLines[i].Color := COL_BORDER;
    end;
  end;
end;

procedure InitializeWizard();
var
  DarkMode, CaptionColor, BorderColor: DWORD;
  HeroPath, TopIconPath, SideIconPath: String;
begin
  { Окно 860x560 в стиле craftsphere-installer-v2.html с нативным перетаскиванием }
  WizardForm.BorderStyle := bsSingle;
  WizardForm.Caption := 'CraftSphere Setup — v1.4.0';
  WizardForm.ClientWidth := 860;
  WizardForm.ClientHeight := 560;
  WizardForm.Color := COL_WIN_BG;
  WizardForm.Position := poScreenCenter;

  DarkMode := 1;
  CaptionColor := COL_SIDEBAR_BG;
  BorderColor := COL_BORDER;
  try
    DwmSetWindowAttribute(WizardForm.Handle, 20, DarkMode, SizeOf(DarkMode));
    DwmSetWindowAttribute(WizardForm.Handle, 35, CaptionColor, SizeOf(CaptionColor));
    DwmSetWindowAttribute(WizardForm.Handle, 34, BorderColor, SizeOf(BorderColor));
  except
  end;

  { Убираем стандартные баннеры Windows-мастера }
  WizardForm.WizardBitmapImage.Visible := False;
  WizardForm.WizardBitmapImage2.Visible := False;
  WizardForm.WizardSmallBitmapImage.Visible := False;
  WizardForm.MainPanel.Visible := False;
  WizardForm.Bevel1.Visible := False;
  WizardForm.Bevel.Visible := False;

  { Кастомный TopBar (44px) }
  TopBarPanel := TPanel.Create(WizardForm);
  TopBarPanel.Parent := WizardForm;
  TopBarPanel.SetBounds(0, 0, 860, 44);
  TopBarPanel.Color := COL_SIDEBAR_BG;
  TopBarPanel.BevelOuter := bvNone;
  TopBarPanel.ParentBackground := False;

  TopSepPanel := TPanel.Create(WizardForm);
  TopSepPanel.Parent := TopBarPanel;
  TopSepPanel.SetBounds(0, 43, 860, 1);
  TopSepPanel.Color := COL_BORDER;
  TopSepPanel.BevelOuter := bvNone;
  TopSepPanel.ParentBackground := False;

  ExtractTemporaryFile('wizard-topbar.bmp');
  TopIconPath := ExpandConstant('{tmp}\wizard-topbar.bmp');
  TopLogoImg := TBitmapImage.Create(WizardForm);
  TopLogoImg.Parent := TopBarPanel;
  TopLogoImg.SetBounds(18, 10, 24, 24);
  TopLogoImg.Bitmap.LoadFromFile(TopIconPath);

  TopTitleLbl := TNewStaticText.Create(WizardForm);
  TopTitleLbl.Parent := TopBarPanel;
  TopTitleLbl.Left := 50;
  TopTitleLbl.Top := 13;
  TopTitleLbl.Font.Name := 'Segoe UI Semibold';
  TopTitleLbl.Font.Size := 10;
  TopTitleLbl.Font.Color := COL_TEXT_PRI;
  TopTitleLbl.Caption := 'CraftSphere Setup';

  TopSubLbl := TNewStaticText.Create(WizardForm);
  TopSubLbl.Parent := TopBarPanel;
  TopSubLbl.Left := 178;
  TopSubLbl.Top := 14;
  TopSubLbl.Font.Name := 'Consolas';
  TopSubLbl.Font.Size := 9;
  TopSubLbl.Font.Color := COL_TEXT_MUT;
  TopSubLbl.Caption := '/  v1.4.0-stable • win-x64';

  { Левый сайдбар (226px) }
  SideBarPanel := TPanel.Create(WizardForm);
  SideBarPanel.Parent := WizardForm;
  SideBarPanel.SetBounds(0, 44, 226, 516);
  SideBarPanel.Color := COL_SIDEBAR_BG;
  SideBarPanel.BevelOuter := bvNone;
  SideBarPanel.ParentBackground := False;

  SideSepPanel := TPanel.Create(WizardForm);
  SideSepPanel.Parent := SideBarPanel;
  SideSepPanel.SetBounds(225, 0, 1, 516);
  SideSepPanel.Color := COL_BORDER;
  SideSepPanel.BevelOuter := bvNone;
  SideSepPanel.ParentBackground := False;

  ExtractTemporaryFile('wizard-sidebar-logo.bmp');
  SideIconPath := ExpandConstant('{tmp}\wizard-sidebar-logo.bmp');
  SideLogoImg := TBitmapImage.Create(WizardForm);
  SideLogoImg.Parent := SideBarPanel;
  SideLogoImg.SetBounds(18, 20, 40, 40);
  SideLogoImg.Bitmap.LoadFromFile(SideIconPath);

  SideBrandLbl := TNewStaticText.Create(WizardForm);
  SideBrandLbl.Parent := SideBarPanel;
  SideBrandLbl.Left := 68;
  SideBrandLbl.Top := 21;
  SideBrandLbl.Font.Name := 'Segoe UI Semibold';
  SideBrandLbl.Font.Size := 11;
  SideBrandLbl.Font.Color := COL_TEXT_PRI;
  SideBrandLbl.Caption := 'CraftSphere';

  SideVerLbl := TNewStaticText.Create(WizardForm);
  SideVerLbl.Parent := SideBarPanel;
  SideVerLbl.Left := 68;
  SideVerLbl.Top := 42;
  SideVerLbl.Font.Name := 'Consolas';
  SideVerLbl.Font.Size := 8;
  SideVerLbl.Font.Color := COL_EMBER;
  SideVerLbl.Caption := 'v1.4.0  •  x64';

  { Степпер в сайдбаре }
  CreateStepperItem(1, 96,  'Обзор',      'Возможности и сборка');
  CreateStepperItem(2, 152, 'Параметры',  'Каталог и компоненты');
  CreateStepperItem(3, 208, 'Установка',  'Развёртывание модулей');
  CreateStepperItem(4, 264, 'Готово',     'Запуск CraftSphere');

  { Нижняя техсводка в сайдбаре }
  SpecTitle1 := TNewStaticText.Create(WizardForm);
  SpecTitle1.Parent := SideBarPanel; SpecTitle1.Left := 18; SpecTitle1.Top := 436;
  SpecTitle1.Font.Name := 'Consolas'; SpecTitle1.Font.Size := 8; SpecTitle1.Font.Color := COL_TEXT_MUT;
  SpecTitle1.Caption := 'Движок';

  SpecVal1 := TNewStaticText.Create(WizardForm);
  SpecVal1.Parent := SideBarPanel; SpecVal1.Left := 110; SpecVal1.Top := 436;
  SpecVal1.Font.Name := 'Consolas'; SpecVal1.Font.Size := 8; SpecVal1.Font.Color := COL_TEXT_SEC;
  SpecVal1.Caption := 'Rust + Fastify';

  SpecTitle2 := TNewStaticText.Create(WizardForm);
  SpecTitle2.Parent := SideBarPanel; SpecTitle2.Left := 18; SpecTitle2.Top := 456;
  SpecTitle2.Font.Name := 'Consolas'; SpecTitle2.Font.Size := 8; SpecTitle2.Font.Color := COL_TEXT_MUT;
  SpecTitle2.Caption := 'Размер';

  SpecVal2 := TNewStaticText.Create(WizardForm);
  SpecVal2.Parent := SideBarPanel; SpecVal2.Left := 110; SpecVal2.Top := 456;
  SpecVal2.Font.Name := 'Consolas'; SpecVal2.Font.Size := 8; SpecVal2.Font.Color := COL_TEXT_SEC;
  SpecVal2.Caption := '~750 МБ';

  SpecTitle3 := TNewStaticText.Create(WizardForm);
  SpecTitle3.Parent := SideBarPanel; SpecTitle3.Left := 18; SpecTitle3.Top := 476;
  SpecTitle3.Font.Name := 'Consolas'; SpecTitle3.Font.Size := 8; SpecTitle3.Font.Color := COL_TEXT_MUT;
  SpecTitle3.Caption := 'Статус';

  SpecVal3 := TNewStaticText.Create(WizardForm);
  SpecVal3.Parent := SideBarPanel; SpecVal3.Left := 110; SpecVal3.Top := 476;
  SpecVal3.Font.Name := 'Consolas'; SpecVal3.Font.Size := 8; SpecVal3.Font.Color := COL_MOSS;
  SpecVal3.Caption := '● Подписан';

  { Правая рабочая область (634px) }
  WizardForm.OuterNotebook.SetBounds(226, 44, 634, 456);
  WizardForm.InnerPage.Color := COL_WIN_BG;
  WizardForm.InnerNotebook.SetBounds(24, 62, 586, 376);
  WizardForm.PageNameLabel.SetBounds(24, 14, 586, 24);
  WizardForm.PageNameLabel.Font.Name := 'Segoe UI Semibold';
  WizardForm.PageNameLabel.Font.Size := 13;
  WizardForm.PageNameLabel.Font.Color := COL_TEXT_PRI;
  WizardForm.PageDescriptionLabel.SetBounds(24, 38, 586, 18);
  WizardForm.PageDescriptionLabel.Font.Size := 9;
  WizardForm.PageDescriptionLabel.Font.Color := COL_TEXT_SEC;

  { Экран 1: Обзор (WelcomePage) }
  WizardForm.WelcomePage.Color := COL_WIN_BG;
  WizardForm.WelcomeLabel1.Visible := False;
  WizardForm.WelcomeLabel2.Visible := False;

  ExtractTemporaryFile('wizard-hero.bmp');
  HeroPath := ExpandConstant('{tmp}\wizard-hero.bmp');
  HeroImg := TBitmapImage.Create(WizardForm);
  HeroImg.Parent := WizardForm.WelcomePage;
  HeroImg.SetBounds(25, 18, 584, 176);
  HeroImg.Bitmap.LoadFromFile(HeroPath);

  CreateBentoCard(
    WizardForm.WelcomePage, 25, 210, 184, 140,
    '7 ядер и моды',
    'Paper, Purpur, Fabric, Forge, NeoForge, Spigot и Vanilla с авто-поиском.',
    COL_EMBER, Card1Panel
  );
  CreateBentoCard(
    WizardForm.WelcomePage, 225, 210, 184, 140,
    'Туннели без роутера',
    'Встроенный Playit.gg, ZeroTier, UPnP и локальная сеть в одном клике.',
    COL_MOSS, Card2Panel
  );
  CreateBentoCard(
    WizardForm.WelcomePage, 425, 210, 184, 140,
    'Умная Java 8/17/21',
    'Автоматический подбор и установка нужной Java из Adoptium.',
    $00F755A8, Card3Panel
  );

  { Финальная страница (wpFinished) }
  WizardForm.FinishedPage.Color := COL_WIN_BG;
  WizardForm.FinishedHeadingLabel.Left := 28;
  WizardForm.FinishedHeadingLabel.Top := 24;
  WizardForm.FinishedHeadingLabel.Width := 578;
  WizardForm.FinishedHeadingLabel.Font.Name := 'Segoe UI Semibold';
  WizardForm.FinishedHeadingLabel.Font.Size := 16;
  WizardForm.FinishedHeadingLabel.Font.Color := COL_TEXT_PRI;
  WizardForm.FinishedLabel.Left := 28;
  WizardForm.FinishedLabel.Top := 66;
  WizardForm.FinishedLabel.Width := 578;
  WizardForm.FinishedLabel.Font.Color := COL_TEXT_SEC;
  WizardForm.RunList.Left := 28;
  WizardForm.RunList.Width := 578;

  { Нижний футер }
  FooterSepPanel := TPanel.Create(WizardForm);
  FooterSepPanel.Parent := WizardForm;
  FooterSepPanel.SetBounds(226, 500, 634, 1);
  FooterSepPanel.Color := COL_BORDER;
  FooterSepPanel.BevelOuter := bvNone;
  FooterSepPanel.ParentBackground := False;

  FooterNoteLbl := TNewStaticText.Create(WizardForm);
  FooterNoteLbl.Parent := WizardForm;
  FooterNoteLbl.Left := 250;
  FooterNoteLbl.Top := 522;
  FooterNoteLbl.Font.Name := 'Consolas';
  FooterNoteLbl.Font.Size := 8;
  FooterNoteLbl.Font.Color := COL_TEXT_MUT;
  FooterNoteLbl.Caption := 'CraftSphere Studio • Win11 x64';

  WizardForm.BackButton.Top := 514;
  WizardForm.BackButton.Left := 502;
  WizardForm.BackButton.Height := 32;
  WizardForm.NextButton.Top := 514;
  WizardForm.NextButton.Left := 598;
  WizardForm.NextButton.Height := 32;
  WizardForm.CancelButton.Top := 514;
  WizardForm.CancelButton.Left := 742;
  WizardForm.CancelButton.Height := 32;

  UpdateStepper(1);
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  case CurPageID of
    wpWelcome:
      begin
        UpdateStepper(1);
        WizardForm.NextButton.Caption := 'Установить →';
      end;
    wpSelectDir, wpSelectTasks, wpReady:
      begin
        UpdateStepper(2);
        if CurPageID = wpReady then
          WizardForm.NextButton.Caption := 'Начать установку'
        else
          WizardForm.NextButton.Caption := 'Далее →';
      end;
    wpInstalling:
      UpdateStepper(3);
    wpFinished:
      begin
        UpdateStepper(4);
        WizardForm.NextButton.Caption := 'Завершить';
      end;
  end;
end;

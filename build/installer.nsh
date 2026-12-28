/**
 * 白砚 · 自定义 NSIS 安装界面
 *
 * 保留 electron-builder 官方的安装 / 卸载 / 注册表 / 快捷方式逻辑，
 * 整个向导从第一屏起都用「白砚」自己的界面：
 *   起始页（选安装位置）→ 进度页（安装完成后就地切成完成画面）
 * 全程同一块无边框画布：高分位图底图 + 原生输入框 / 进度条 / 按钮，不出现 Windows 默认向导页面。
 *
 * 资源：build/installer-{start,bg,done}@<档位>.bmp，由 scripts/make-installer-art.mjs
 * 从 build/installer-{start,bg,done}.html 渲染并转换（档位 100/125/150/175/200）。
 * 系统自带的「安装方式（所有用户/仅我）」与「选择目录」页在 package.json 与 customInstallMode 里关掉，
 * 由起始页统一接管（固定按当前用户安装，目录可在起始页更换）。
 *
 * 实现要点（改之前先读，都是踩过的坑）：
 * 1. System::Call 必须写明返回类型（`p .R1` / `i .R1`），省略时输出寄存器为空；
 *    同一寄存器不要既作输入又作输出。
 * 2. 在 .onInit 里把线程切成 DPI 感知后，NSIS 自带页面会按物理像素放大；
 *    本脚本所有坐标以 1000x628 设计稿为基准，乘 $BaiyanScale / 100 得物理像素。
 * 3. 向导只有两页：起始页（Page custom BaiyanStartShow）+ 进度页（MUI instfiles）。
 *    「完成画面」不另开页面，就在进度页里就地切换（customFinishPage 必须留空宏，
 *    electron-builder 才不会插入系统完成页）。下面几条决定了只能这么做：
 *    - 给进度页定义 MUI_PAGE_CUSTOMFUNCTION_LEAVE（哪怕函数体只有 Nop），或在进度页后面接
 *      `Page custom xxx`，安装段结束后向导都不会前进/结束（停在上一步禁用、按钮写着关闭的半残状态，
 *      或进程直接退出 0x0）；
 *    - 进度页里为了刷新百分比而建的 nsDialogs 隐藏对话框（没走过 nsDialogs::Show）会带歪
 *      nsDialogs 插件状态：之后再有任何页面用 ${NSD_Create*} 建控件都会失败甚至栈溢出崩溃
 *      （0xC00000FD）。所以完成态不能是 nsDialogs 页面，也不能是 MUI 完成页；
 *    - .onInstSuccess 在这套页面结构下不会触发（实测），别指望它。
 * 4. 完成时机的捕获：安装段最后一件事（customInstall → BaiyanInstEnd）切完成画面；
 *    之后 NSIS 自己还会把外层三个原生按钮改成「关闭(&L)」并把它们重新显示。
 *    对策：进度页 SHOW 时就把原生按钮 id 1/2/3 挪到屏幕外（只改位置，NSIS 不会再动位置），
 *    完成态的「立即体验」按钮自己建：原生 Button、父窗口 $HWNDPARENT、控件 ID=1（IDOK）、
 *    样式 BS_OWNERDRAW —— 点击由系统按 IDOK 处理（关闭向导，.onGUIEnd 启动白砚）；
 *    BS_OWNERDRAW 在 NSIS 里没人响应 WM_DRAWITEM，所以按钮什么都不画，
 *    NSIS 在完成时把它标题改成「关闭(&L)」也看不见；胶囊底和「立即体验」四个字直接画在
 *    build/installer-done.html（位图 installer-done@*.bmp）对应的位置（BAIYAN_PILL_*）。
 * 5. nsDialogs::Create 会把父窗口禁用（模态）：进度页那个隐藏对话框创建后必须立刻
 *    EnableWindow($HWNDPARENT, 1) 恢复，否则安装完成后向导结束不了。
 * 6. PBM_GETRANGE 在本机实测 wParam=0 才返回上限（文档写反），wParam=1 返回下限（为 0）。
 * 7. 进度条与背景位图同属内层对话框，必须把进度条 SetWindowPos 到 z 序顶端
 *    （hWndInsertAfter=0），否则会被后创建的位图控件盖住；
 *    先 SetWindowTheme(进度条,"","") 关掉主题，PBM_SETBARCOLOR 才会生效。
 * 8. 定时器回调（BaiyanTimer）里只能用 NSIS 内置指令，绝不能调插件（System::Call / Call 到含
 *    System::Call 的函数都不行）。Nsis7z::Extract 解压时会泵消息，此时定时器回调重入 NSIS
 *    虚拟机，再嵌套一次插件调用会让安装器直接崩溃（0xC0000005）或卡死在半路。
 *    百分比文字用内置 SendMessage(WM_SETTEXT) 更新。安装段结束（BaiyanInstEnd）后定时器不再触发。
 */

!include "LogicLib.nsh"
!include "nsDialogs.nsh"

!ifndef BUILD_UNINSTALLER

!define /ifndef BAIYAN_ACCENT_RGB 0x9E3B2B   ; SetCtlColors 用 0xRRGGBB
!define /ifndef BAIYAN_ACCENT_BGR 0x002B3B9E ; PBM_SETBARCOLOR 用 COLORREF(BGR)
!define /ifndef BAIYAN_TRACK_BGR  0x00DAE4E8 ; PBM_SETBKCOLOR 用 COLORREF(BGR)

!define /ifndef SS_BITMAP 0x000E
!define /ifndef SS_RIGHT 0x0002
!define /ifndef STM_SETIMAGE 0x0172
!define /ifndef IMAGE_BITMAP 0
!define /ifndef LR_LOADFROMFILE 0x0010
!define /ifndef WM_SETFONT 0x0030
!define /ifndef WM_SETTEXT 0x000C
!define /ifndef WM_CLOSE 0x0010
!define /ifndef BM_CLICK 0x00F5
!define /ifndef PBM_GETRANGE 0x0407
!define /ifndef PBM_GETPOS 0x0408
!define /ifndef PBM_SETBARCOLOR 0x0409
!define /ifndef PBM_SETBKCOLOR 0x040A
!define /ifndef WS_CHILD 0x40000000
!define /ifndef WS_VISIBLE 0x10000000
!define /ifndef WS_CLIPSIBLINGS 0x04000000
!define /ifndef WS_TABSTOP 0x00010000
!define /ifndef BS_OWNERDRAW 0x0000000B
!define /ifndef SW_HIDE 0
!define /ifndef SW_SHOWNOACTIVATE 4

; 设计稿（1000x628）里的关键几何（量自 build/installer-*@100.png）
!define BAIYAN_TRACK_X 62
!define BAIYAN_TRACK_Y 479
!define BAIYAN_TRACK_W 876
!define BAIYAN_TRACK_H 9
!define BAIYAN_PCT_X 760
!define BAIYAN_PCT_Y 437
!define BAIYAN_PCT_W 178
!define BAIYAN_PCT_H 30
!define BAIYAN_PILL_X 829
!define BAIYAN_PILL_Y 567
!define BAIYAN_PILL_W 108
!define BAIYAN_PILL_H 40
; 起始页：路径输入框（底图白框内）、浏览 / 取消按钮
!define BAIYAN_EDIT_X 70
!define BAIYAN_EDIT_Y 481
!define BAIYAN_EDIT_W 684
!define BAIYAN_EDIT_H 30
!define BAIYAN_BROWSE_X 780
!define BAIYAN_BROWSE_Y 477
!define BAIYAN_BROWSE_W 158
!define BAIYAN_BROWSE_H 40
!define BAIYAN_CANCEL_X 711
!define BAIYAN_CANCEL_Y 567
!define BAIYAN_CANCEL_W 108
!define BAIYAN_CANCEL_H 40

Var BaiyanScale     ; 选用的位图档位：100/125/150/175/200
Var BaiyanW         ; 画布物理宽
Var BaiyanH         ; 画布物理高
Var BaiyanProgress  ; NSIS 原生进度条句柄
Var BaiyanPct       ; 百分比文字控件
Var BaiyanPctFont   ; 百分比字体
Var BaiyanBtnFont   ; 按钮字体
Var BaiyanInner     ; 内层页面对话框
Var BaiyanCanvas    ; 底图与文字挂载的对话框（进度页=内层页面对话框，起始页=nsDialogs 对话框）
Var BaiyanOverlay   ; nsDialogs 对话框（起始页即页面本身；进度页是隐藏挂定时器的那一个）
Var BaiyanEdit      ; 起始页路径输入框
Var BaiyanBg        ; 底图 Static 窗口句柄（进度页创建，完成时换图）
Var BaiyanGo        ; 完成态「立即体验」按钮（自建原生 Button，不进 NSIS 的按钮管理）
Var BaiyanDone      ; 是否已完成安装（.onGUIEnd 据此决定是否启动白砚）

; 固定按「当前用户」安装。multiUserUi 的安装方式页检测到这个开关会自己跳过，
; 于是向导第一页就是我们的起始页。
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; 起始页插在原生页面之后、安装进度页之前；进度页的 SHOW 回调交给 BaiyanInstShow。
; 注意：这里绝不能定义 MUI_PAGE_CUSTOMFUNCTION_LEAVE —— 实测只要给进度页挂了自定义 LEAVE，
; 安装段结束后向导就不会再自动前进到下一页（进程直接退出或停在半残状态）。
!macro customPageAfterChangeDir
  Page custom BaiyanStartShow
  !ifndef MUI_PAGE_CUSTOMFUNCTION_SHOW
    !define MUI_PAGE_CUSTOMFUNCTION_SHOW BaiyanInstShow
  !endif
!macroend

; 完成画面直接融进进度页（见 BaiyanShowDone），不再另开页面。
; 这个宏必须保留（哪怕是空的）：electron-builder 检测到它就不会再插入系统默认的完成页。
!macro customFinishPage
!macroend

/** 初始化：DPI 感知 + 选档位 + 释放三张位图到 $PLUGINSDIR（在 .onInit 内、建窗之前执行） */
!macro customInit
  InitPluginsDir
  System::Call 'user32::SetThreadDpiAwarenessContext(p -4) p .R0'
  ${If} $R0 == 0
    System::Call 'user32::SetProcessDPIAware() i .R0'
  ${EndIf}
  System::Call 'user32::GetDC(p 0) p .R0'
  System::Call 'gdi32::GetDeviceCaps(p $R0, i 88) i .R1' ; LOGPIXELSX
  System::Call 'user32::ReleaseDC(p 0, p $R0) i .R2'
  IntOp $BaiyanScale $R1 * 100
  IntOp $BaiyanScale $BaiyanScale / 96

  ${If} $BaiyanScale < 111
    StrCpy $BaiyanScale 100
  ${ElseIf} $BaiyanScale < 136
    StrCpy $BaiyanScale 125
  ${ElseIf} $BaiyanScale < 161
    StrCpy $BaiyanScale 150
  ${ElseIf} $BaiyanScale < 186
    StrCpy $BaiyanScale 175
  ${Else}
    StrCpy $BaiyanScale 200
  ${EndIf}

  IntOp $BaiyanW 1000 * $BaiyanScale
  IntOp $BaiyanW $BaiyanW / 100
  IntOp $BaiyanH 628 * $BaiyanScale
  IntOp $BaiyanH $BaiyanH / 100

  ${If} $BaiyanScale == 100
    File /oname=$PLUGINSDIR\installer-start.bmp "${PROJECT_DIR}\build\installer-start@100.bmp"
    File /oname=$PLUGINSDIR\installer-bg.bmp "${PROJECT_DIR}\build\installer-bg@100.bmp"
    File /oname=$PLUGINSDIR\installer-done.bmp "${PROJECT_DIR}\build\installer-done@100.bmp"
  ${ElseIf} $BaiyanScale == 125
    File /oname=$PLUGINSDIR\installer-start.bmp "${PROJECT_DIR}\build\installer-start@125.bmp"
    File /oname=$PLUGINSDIR\installer-bg.bmp "${PROJECT_DIR}\build\installer-bg@125.bmp"
    File /oname=$PLUGINSDIR\installer-done.bmp "${PROJECT_DIR}\build\installer-done@125.bmp"
  ${ElseIf} $BaiyanScale == 150
    File /oname=$PLUGINSDIR\installer-start.bmp "${PROJECT_DIR}\build\installer-start@150.bmp"
    File /oname=$PLUGINSDIR\installer-bg.bmp "${PROJECT_DIR}\build\installer-bg@150.bmp"
    File /oname=$PLUGINSDIR\installer-done.bmp "${PROJECT_DIR}\build\installer-done@150.bmp"
  ${ElseIf} $BaiyanScale == 175
    File /oname=$PLUGINSDIR\installer-start.bmp "${PROJECT_DIR}\build\installer-start@175.bmp"
    File /oname=$PLUGINSDIR\installer-bg.bmp "${PROJECT_DIR}\build\installer-bg@175.bmp"
    File /oname=$PLUGINSDIR\installer-done.bmp "${PROJECT_DIR}\build\installer-done@175.bmp"
  ${Else}
    File /oname=$PLUGINSDIR\installer-start.bmp "${PROJECT_DIR}\build\installer-start@200.bmp"
    File /oname=$PLUGINSDIR\installer-bg.bmp "${PROJECT_DIR}\build\installer-bg@200.bmp"
    File /oname=$PLUGINSDIR\installer-done.bmp "${PROJECT_DIR}\build\installer-done@200.bmp"
  ${EndIf}
!macroend

/** 主窗口改成无边框画布并居中，内层页面对话框铺满 */
Function BaiyanPrepare
  System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -16) i .R0'
  IntOp $R0 $R0 & 0xFF38FFFF
  IntOp $R0 $R0 | 0x80000000 ; WS_POPUP
  System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -16, i $R0) i .R1'
  System::Call 'user32::GetSystemMetrics(i 0) i .R2'
  System::Call 'user32::GetSystemMetrics(i 1) i .R3'
  IntOp $R2 $R2 - $BaiyanW
  IntOp $R2 $R2 / 2
  IntOp $R3 $R3 - $BaiyanH
  IntOp $R3 $R3 / 2
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i $R2, i $R3, i $BaiyanW, i $BaiyanH, i 0x0074) i .R1'
  FindWindow $BaiyanInner `#32770` `` $HWNDPARENT
  ${If} $BaiyanInner <> 0
    System::Call 'user32::SetWindowPos(p $BaiyanInner, p 0, i 0, i 0, i $BaiyanW, i $BaiyanH, i 0x0014) i .R1'
  ${EndIf}
FunctionEnd

/** 隐藏 NSIS 默认控件：外层按钮 / 分隔线 / 版本号；内层除进度条外的全部控件 */
Function BaiyanHideDecor
  System::Call 'user32::FindWindowEx(p $HWNDPARENT, p 0, p 0, p 0) p .R2'
  ${While} $R2 <> 0
    ${If} $R2 <> $BaiyanInner
      ShowWindow $R2 ${SW_HIDE}
    ${EndIf}
    System::Call 'user32::FindWindowEx(p $HWNDPARENT, p $R2, p 0, p 0) p .R2'
  ${EndWhile}
  ${If} $BaiyanInner != 0
    System::Call 'user32::FindWindowEx(p $BaiyanInner, p 0, p 0, p 0) p .R2'
    ${While} $R2 <> 0
      ${If} $R2 <> $BaiyanProgress
        ShowWindow $R2 ${SW_HIDE}
      ${EndIf}
      System::Call 'user32::FindWindowEx(p $BaiyanInner, p $R2, p 0, p 0) p .R2'
    ${EndWhile}
  ${EndIf}
FunctionEnd

/** 把一个窗口挪到屏幕外（$R6 = 句柄）：系统按钮即使被 NSIS 重新显示也看不见 */
Function BaiyanPark
  ${If} $R6 <> 0
    System::Call 'user32::SetWindowPos(p $R6, p 0, i -32000, i -32000, i 8, i 8, i 0x0014) i .R4'
  ${EndIf}
FunctionEnd

/** 创建铺满画布的位图背景（输入 $R9 = bmp 路径），挂到 $BaiyanCanvas */
Function BaiyanLoadBg
  System::Call 'kernel32::GetModuleHandle(p 0) p .R5'
  System::Call 'user32::CreateWindowEx(i 0, w "Static", w "", i ${WS_CHILD}|${WS_VISIBLE}|${WS_CLIPSIBLINGS}|${SS_BITMAP}, i 0, i 0, i $BaiyanW, i $BaiyanH, p $BaiyanCanvas, p 0, p $R5, p 0) p .R0'
  StrCpy $BaiyanBg $R0
  System::Call 'user32::LoadImage(p 0, t "$R9", i ${IMAGE_BITMAP}, i 0, i 0, i ${LR_LOADFROMFILE}) p .R1'
  ${If} $R1 <> 0
    SendMessage $R0 ${STM_SETIMAGE} ${IMAGE_BITMAP} $R1 $R2
  ${EndIf}
FunctionEnd

/** 创建字体：$R0=设计稿字高(px)，$R1=字重；结果放 $R2 */
Function BaiyanFontCreate
  Push $R3
  IntOp $R3 $R0 * $BaiyanScale
  IntOp $R3 $R3 / 100
  IntOp $R3 0 - $R3
  System::Call 'gdi32::CreateFont(i $R3, i 0, i 0, i 0, i $R1, i 0, i 0, i 0, i 1, i 0, i 0, i 5, i 0, w "Microsoft YaHei") p .R2'
  Pop $R3
FunctionEnd

/** 清理上一个 nsDialogs 页面留下的状态 */
Function BaiyanResetPage
  StrCpy $BaiyanOverlay ""
  StrCpy $BaiyanCanvas ""
  StrCpy $BaiyanInner ""
  StrCpy $BaiyanProgress ""
  StrCpy $BaiyanPct ""
  StrCpy $BaiyanEdit ""
  StrCpy $BaiyanBg ""
  StrCpy $BaiyanGo ""
  StrCpy $BaiyanDone 0
FunctionEnd

; ======================================================================
; 起始页：选择安装位置
; ======================================================================
Function BaiyanStartShow
  Call BaiyanResetPage
  Call BaiyanPrepare
  Call BaiyanHideDecor

  nsDialogs::Create 1018
  Pop $BaiyanOverlay
  ${If} $BaiyanOverlay == error
    Abort
  ${EndIf}
  System::Call 'user32::SetWindowPos(p $BaiyanOverlay, p 0, i 0, i 0, i $BaiyanW, i $BaiyanH, i 0x0014) i .R0'
  StrCpy $BaiyanCanvas $BaiyanOverlay
  StrCpy $R9 "$PLUGINSDIR\installer-start.bmp"
  Call BaiyanLoadBg

  ; 路径输入框（去掉边框，贴在底图的白框里）
  StrCpy $R0 15
  StrCpy $R1 400
  Call BaiyanFontCreate
  StrCpy $BaiyanPctFont $R2
  IntOp $R0 ${BAIYAN_EDIT_X} * $BaiyanScale
  IntOp $R0 $R0 / 100
  IntOp $R1 ${BAIYAN_EDIT_Y} * $BaiyanScale
  IntOp $R1 $R1 / 100
  IntOp $R2 ${BAIYAN_EDIT_W} * $BaiyanScale
  IntOp $R2 $R2 / 100
  IntOp $R3 ${BAIYAN_EDIT_H} * $BaiyanScale
  IntOp $R3 $R3 / 100
  ${NSD_CreateText} $R0 $R1 $R2 $R3 "$INSTDIR"
  Pop $BaiyanEdit
  System::Call 'user32::GetWindowLongW(p $BaiyanEdit, i -16) i .R4'
  IntOp $R4 $R4 & 0xFF7FFFFF ; 去掉 WS_BORDER
  System::Call 'user32::SetWindowLongW(p $BaiyanEdit, i -16, i $R4) i .R0'
  System::Call 'user32::GetWindowLongW(p $BaiyanEdit, i -20) i .R4'
  IntOp $R4 $R4 & 0xFFFFFDFF ; 去掉 WS_EX_CLIENTEDGE
  System::Call 'user32::SetWindowLongW(p $BaiyanEdit, i -20, i $R4) i .R0'
  ; 改完样式要通知窗口重算边框，否则旧边框还留在屏幕上
  System::Call 'user32::SetWindowPos(p $BaiyanEdit, p 0, i 0, i 0, i 0, i 0, i 0x0037) i .R0'
  SetCtlColors $BaiyanEdit 0x1B1F24 0xFFFFFF
  SendMessage $BaiyanEdit ${WM_SETFONT} $BaiyanPctFont 1 $R0

  StrCpy $R0 14
  StrCpy $R1 600
  Call BaiyanFontCreate
  StrCpy $BaiyanBtnFont $R2

  ; 浏览…
  IntOp $R0 ${BAIYAN_BROWSE_X} * $BaiyanScale
  IntOp $R0 $R0 / 100
  IntOp $R1 ${BAIYAN_BROWSE_Y} * $BaiyanScale
  IntOp $R1 $R1 / 100
  IntOp $R2 ${BAIYAN_BROWSE_W} * $BaiyanScale
  IntOp $R2 $R2 / 100
  IntOp $R3 ${BAIYAN_BROWSE_H} * $BaiyanScale
  IntOp $R3 $R3 / 100
  ${NSD_CreateButton} $R0 $R1 $R2 $R3 "浏览…"
  Pop $R6
  SendMessage $R6 ${WM_SETFONT} $BaiyanBtnFont 1 $R0
  ${NSD_OnClick} $R6 BaiyanBrowse

  ; 取消
  IntOp $R0 ${BAIYAN_CANCEL_X} * $BaiyanScale
  IntOp $R0 $R0 / 100
  IntOp $R1 ${BAIYAN_CANCEL_Y} * $BaiyanScale
  IntOp $R1 $R1 / 100
  IntOp $R2 ${BAIYAN_CANCEL_W} * $BaiyanScale
  IntOp $R2 $R2 / 100
  IntOp $R3 ${BAIYAN_CANCEL_H} * $BaiyanScale
  IntOp $R3 $R3 / 100
  ${NSD_CreateButton} $R0 $R1 $R2 $R3 "取消"
  Pop $R6
  SendMessage $R6 ${WM_SETFONT} $BaiyanBtnFont 1 $R0
  ${NSD_OnClick} $R6 BaiyanStartCancel

  ; 开始安装（主按钮）
  IntOp $R0 ${BAIYAN_PILL_X} * $BaiyanScale
  IntOp $R0 $R0 / 100
  IntOp $R1 ${BAIYAN_PILL_Y} * $BaiyanScale
  IntOp $R1 $R1 / 100
  IntOp $R2 ${BAIYAN_PILL_W} * $BaiyanScale
  IntOp $R2 $R2 / 100
  IntOp $R3 ${BAIYAN_PILL_H} * $BaiyanScale
  IntOp $R3 $R3 / 100
  ${NSD_CreateButton} $R0 $R1 $R2 $R3 "开始安装"
  Pop $R6
  SendMessage $R6 ${WM_SETFONT} $BaiyanBtnFont 1 $R0
  ${NSD_OnClick} $R6 BaiyanStartNext

  ; 底图压到 z 序最底：它是直接用 CreateWindowEx 建的 Static（没带 WS_CLIPSIBLINGS），
  ; 不压底会把后建的输入框和三个按钮盖住（控件树里都在、IsWindowVisible 也为真，就是画不出来）。
  ${If} $BaiyanBg <> ""
    System::Call 'user32::SetWindowPos(p $BaiyanBg, p 1, i 0, i 0, i 0, i 0, i 0x0013) i .R0'
  ${EndIf}

  nsDialogs::Show
FunctionEnd

/** 起始页：浏览文件夹 */
Function BaiyanBrowse
  nsDialogs::SelectFolderDialog "选择安装位置" "$INSTDIR"
  Pop $R0
  ${If} $R0 != "error"
  ${AndIf} $R0 != ""
    StrCpy $INSTDIR $R0
    ${NSD_SetText} $BaiyanEdit "$INSTDIR"
  ${EndIf}
FunctionEnd

/** 起始页：开始安装 → 写回 $INSTDIR 并替用户点「下一步」进入安装 */
Function BaiyanStartNext
  ${NSD_GetText} $BaiyanEdit $INSTDIR
  ; 去掉末尾多余的反斜杠（保留 D:\ 这类根目录）
  ${If} $INSTDIR != ""
    StrLen $R0 $INSTDIR
    ${While} $R0 > 3
      StrCpy $R1 $INSTDIR "" -1
      ${If} $R1 != "\"
        ${ExitWhile}
      ${EndIf}
      StrCpy $INSTDIR $INSTDIR -1
      IntOp $R0 $R0 - 1
    ${EndWhile}
  ${EndIf}
  ${If} $INSTDIR == ""
    MessageBox MB_OK|MB_ICONEXCLAMATION "请先选择安装位置。" /SD IDOK
    Return
  ${EndIf}
  GetDlgItem $R1 $HWNDPARENT 1
  System::Call 'user32::PostMessageW(p $R1, i ${BM_CLICK}, p 0, p 0) i .R0'
FunctionEnd

/** 起始页：取消 */
Function BaiyanStartCancel
  SendMessage $HWNDPARENT ${WM_CLOSE} 0 0 $R0
FunctionEnd

; ======================================================================
; 进度页：位图底图 + 原生进度条 + 百分比 + 原生取消按钮
; ======================================================================

/** 百分比数字跟随真实进度条；到 100% 且 Next 可用后自动前进 */
Function BaiyanTimer
  ${If} $BaiyanProgress == ""
    Return
  ${EndIf}
  ${If} $BaiyanPct == ""
    Return
  ${EndIf}
  SendMessage $BaiyanProgress ${PBM_GETPOS} 0 0 $0
  ; 注意：PBM_GETRANGE 在本机实测 wParam=0 才返回上限，wParam=1 返回下限
  SendMessage $BaiyanProgress ${PBM_GETRANGE} 0 0 $1
  ${If} $1 <= 0
    Return
  ${EndIf}
  IntOp $0 $0 * 100
  IntOp $0 $0 / $1
  ${If} $0 > 100
    StrCpy $0 100
  ${EndIf}
  SendMessage $BaiyanPct ${WM_SETTEXT} 0 "STR:$0%" $2
FunctionEnd

Function BaiyanInstShow
  ; 只清句柄，不销毁：nsDialogs 页面离开时 NSIS 已回收它自己的对话框
  StrCpy $BaiyanOverlay ""
  StrCpy $BaiyanPct ""
  StrCpy $BaiyanPctFont ""
  StrCpy $BaiyanBtnFont ""
  StrCpy $BaiyanInner ""
  StrCpy $BaiyanEdit ""
  Call BaiyanPrepare
  ${If} $BaiyanInner == 0
    Return
  ${EndIf}

  System::Call 'user32::FindWindowEx(p $BaiyanInner, p 0, w "msctls_progress32", p 0) p .R2'
  StrCpy $BaiyanProgress $R2
  Call BaiyanHideDecor

  StrCpy $BaiyanCanvas $BaiyanInner
  StrCpy $R9 "$PLUGINSDIR\installer-bg.bmp"
  Call BaiyanLoadBg

  ; 进度条：关闭主题 → 墨红配色 → 挪到底图预留的轨道 → 提到 z 序顶端
  ${If} $BaiyanProgress != ""
    System::Call 'uxtheme::SetWindowTheme(p $BaiyanProgress, w "", w "") i .R0'
    SendMessage $BaiyanProgress ${PBM_SETBKCOLOR} 0 ${BAIYAN_TRACK_BGR} $R0
    SendMessage $BaiyanProgress ${PBM_SETBARCOLOR} 0 ${BAIYAN_ACCENT_BGR} $R0
    IntOp $R0 ${BAIYAN_TRACK_X} * $BaiyanScale
    IntOp $R0 $R0 / 100
    IntOp $R1 ${BAIYAN_TRACK_Y} * $BaiyanScale
    IntOp $R1 $R1 / 100
    IntOp $R2 ${BAIYAN_TRACK_W} * $BaiyanScale
    IntOp $R2 $R2 / 100
    IntOp $R3 ${BAIYAN_TRACK_H} * $BaiyanScale
    IntOp $R3 $R3 / 100
    System::Call 'user32::SetWindowPos(p $BaiyanProgress, p 0, i $R0, i $R1, i $R2, i $R3, i 0x0050) i .R4'
  ${EndIf}

  ; 百分比数字（右对齐到轨道右端）
  StrCpy $R0 15
  StrCpy $R1 700
  Call BaiyanFontCreate
  StrCpy $BaiyanPctFont $R2
  IntOp $R0 ${BAIYAN_PCT_X} * $BaiyanScale
  IntOp $R0 $R0 / 100
  IntOp $R1 ${BAIYAN_PCT_Y} * $BaiyanScale
  IntOp $R1 $R1 / 100
  IntOp $R2 ${BAIYAN_PCT_W} * $BaiyanScale
  IntOp $R2 $R2 / 100
  IntOp $R3 ${BAIYAN_PCT_H} * $BaiyanScale
  IntOp $R3 $R3 / 100
  System::Call 'kernel32::GetModuleHandle(p 0) p .R5'
  System::Call 'user32::CreateWindowEx(i 0, w "Static", w "0%", i ${WS_CHILD}|${WS_VISIBLE}|${SS_RIGHT}, i $R0, i $R1, i $R2, i $R3, p $BaiyanCanvas, p 0, p $R5, p 0) p .R6'
  StrCpy $BaiyanPct $R6
  ${If} $BaiyanPct <> ""
    SetCtlColors $BaiyanPct ${BAIYAN_ACCENT_RGB} transparent
    SendMessage $BaiyanPct ${WM_SETFONT} $BaiyanPctFont 1 $R0
    SendMessage $BaiyanPct ${WM_SETTEXT} 0 "STR:0%" $R0
  ${EndIf}

  ; 停靠系统自带的三个按钮（下一步 / 取消 / 上一步）：全部挪到屏幕外。
  ; 安装完成时 NSIS 会把它们改成「关闭(&L)」并重新显示（除位置以外还会改文字/可用性），
  ; 只要位置在屏幕外，它就永远不可见；完成态的「立即体验」由我们自建的按钮负责。
  GetDlgItem $R6 $HWNDPARENT 1
  Call BaiyanPark
  GetDlgItem $R6 $HWNDPARENT 2
  Call BaiyanPark
  GetDlgItem $R6 $HWNDPARENT 3
  Call BaiyanPark

  ; 「立即体验」：自建原生 Button，父窗口是 $HWNDPARENT、控件 ID = 1（IDOK）。
  ; 安装完成后才显示；点击时系统按「完成」按钮处理 —— 关闭向导，.onGUIEnd 里启动白砚。
  StrCpy $R0 14
  StrCpy $R1 600
  Call BaiyanFontCreate
  StrCpy $BaiyanBtnFont $R2
  IntOp $R0 ${BAIYAN_PILL_X} * $BaiyanScale
  IntOp $R0 $R0 / 100
  IntOp $R1 ${BAIYAN_PILL_Y} * $BaiyanScale
  IntOp $R1 $R1 / 100
  IntOp $R2 ${BAIYAN_PILL_W} * $BaiyanScale
  IntOp $R2 $R2 / 100
  IntOp $R3 ${BAIYAN_PILL_H} * $BaiyanScale
  IntOp $R3 $R3 / 100
  System::Call 'kernel32::GetModuleHandle(p 0) p .R5'
  System::Call 'user32::CreateWindowEx(i 0, w "Button", w "立即体验", i ${WS_CHILD}|${WS_TABSTOP}|${BS_OWNERDRAW}, i $R0, i $R1, i $R2, i $R3, p $HWNDPARENT, p 1, p $R5, p 0) p .R6'
  StrCpy $BaiyanGo $R6
  ${If} $BaiyanGo <> ""
    SendMessage $BaiyanGo ${WM_SETFONT} $BaiyanBtnFont 1 $R0
    System::Call 'user32::SetWindowPos(p $BaiyanGo, p 0, i 0, i 0, i 0, i 0, i 0x0013) i .R4'
  ${EndIf}

  ; 隐藏的 nsDialogs 对话框：只负责在安装过程中刷新百分比文字。
  ; nsDialogs::Create 会把父窗口禁用（模态），必须立刻 EnableWindow 恢复，否则向导无法关闭。
  nsDialogs::Create 1018
  Pop $BaiyanOverlay
  ${If} $BaiyanOverlay != error
    System::Call 'user32::EnableWindow(p $HWNDPARENT, i 1) i .R0'
    ${NSD_CreateTimer} BaiyanTimer 120
  ${EndIf}
FunctionEnd

; ======================================================================
; 安装段末尾（customInstall）：把进度页就地切换成完成画面
; ======================================================================
!macro customInstall
  Call BaiyanInstEnd
!macroend

Function BaiyanInstEnd
  StrCpy $BaiyanDone 1
  ${If} $BaiyanPct != ""
    SendMessage $BaiyanPct ${WM_SETTEXT} 0 "STR:100%" $R0
  ${EndIf}
  Call BaiyanShowDone
FunctionEnd

; 把当前进度页画面切成完成态：
; 藏进度条 / 百分比，底图换成 done，显示自建的「立即体验」按钮
Function BaiyanShowDone
  ${If} $BaiyanProgress != ""
    ShowWindow $BaiyanProgress ${SW_HIDE}
  ${EndIf}
  ${If} $BaiyanPct != ""
    ShowWindow $BaiyanPct ${SW_HIDE}
  ${EndIf}

  ; 底图：installer-bg.bmp → installer-done.bmp（同一张 Static，尺寸一致）
  ${If} $BaiyanBg != ""
    System::Call 'user32::LoadImage(p 0, t "$PLUGINSDIR\installer-done.bmp", i ${IMAGE_BITMAP}, i 0, i 0, i ${LR_LOADFROMFILE}) p .R1'
    ${If} $R1 <> 0
      SendMessage $BaiyanBg ${STM_SETIMAGE} ${IMAGE_BITMAP} $R1 $R2
    ${EndIf}
  ${EndIf}

  ${If} $BaiyanGo != ""
    SendMessage $BaiyanGo ${WM_SETFONT} $BaiyanBtnFont 1 $R0
    System::Call 'user32::SetWindowPos(p $BaiyanGo, p 0, i 0, i 0, i 0, i 0, i 0x0063) i .R4'
    System::Call 'user32::EnableWindow(p $BaiyanGo, i 1) i .R4'
  ${EndIf}
FunctionEnd

; 安装器窗口关闭时：只有已完成安装（BaiyanDone=1）才启动白砚
Function .onGUIEnd
  ${If} $BaiyanDone == 1
  ${AndIf} $INSTDIR != ""
  ${AndIf} ${FileExists} "$INSTDIR\白砚.exe"
    ExecShell "open" "$INSTDIR\白砚.exe"
  ${EndIf}
FunctionEnd

!endif ; BUILD_UNINSTALLER

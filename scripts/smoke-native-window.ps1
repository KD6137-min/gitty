# Test helper for the tray-icon 0.25.1 message protocol pinned by Cargo.lock.
param([int]$AppPid, [string]$Action='inspect', [int]$CommandId=0)
$ErrorActionPreference='Stop'
$OutputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class GittyWindow {
 [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
 [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left,Top,Right,Bottom; }
 [StructLayout(LayoutKind.Sequential)] public struct Monitor { public uint Size; public Rect Screen,Work; public uint Flags; }
 public delegate bool EnumProc(IntPtr w, IntPtr data);
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr p);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr w,out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr w,StringBuilder b,int n);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassNameW(IntPtr w,StringBuilder b,int n);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr w,out Rect r);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr w);
 [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr w);
 [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr w,uint flags);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern bool GetMonitorInfoW(IntPtr m,ref Monitor info);
 [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr w,uint msg,IntPtr wp,IntPtr lp);
 [DllImport("user32.dll")] public static extern IntPtr SendMessageW(IntPtr w,uint msg,IntPtr wp,IntPtr lp);
 [DllImport("user32.dll")] public static extern int GetMenuItemCount(IntPtr m);
 [DllImport("user32.dll")] public static extern uint GetMenuItemID(IntPtr m,int pos);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetMenuStringW(IntPtr m,uint item,StringBuilder s,int n,uint flags);
 public static string Dump(int target) {
   var lines=new List<string>();EnumWindows((w,p)=>{uint id;GetWindowThreadProcessId(w,out id);if(id==target){var a=new StringBuilder(256);var b=new StringBuilder(256);GetWindowTextW(w,a,256);GetClassNameW(w,b,256);lines.Add(w+":"+a+":"+b);}return true;},IntPtr.Zero);return string.Join(";",lines);
 }
 public static IntPtr Find(int target,string title,string cls) {
   IntPtr found=IntPtr.Zero;
   EnumWindows((w,p)=>{ uint id; GetWindowThreadProcessId(w,out id); if(id!=target)return true;
    var a=new StringBuilder(256); var b=new StringBuilder(256); GetWindowTextW(w,a,256);GetClassNameW(w,b,256);
    if((string.IsNullOrEmpty(title)||a.ToString().StartsWith(title))&&(string.IsNullOrEmpty(cls)||b.ToString()==cls)){found=w;return false;}return true;
   },IntPtr.Zero);return found;
 }
}
"@
# Measure physical coordinates, matching the per-monitor-DPI-aware app.
$previousDpi=[GittyWindow]::SetThreadDpiAwarenessContext([IntPtr](-4))
$main=[GittyWindow]::Find($AppPid,'Gitty',$null)
$tray=[GittyWindow]::Find($AppPid,$null,'tray_icon_app')
if($Action -eq 'menu') {
 if($tray -eq [IntPtr]::Zero){throw 'No tray window'}
 $menuWindow=[IntPtr]::Zero
 for($attempt=0;$attempt -lt 3 -and $menuWindow -eq [IntPtr]::Zero;$attempt++) {
   [void][GittyWindow]::PostMessageW($tray,6002,[IntPtr]::Zero,[IntPtr]0x205)
   for($poll=0;$poll -lt 20;$poll++) {
     Start-Sleep -Milliseconds 50
     $menuWindow=[GittyWindow]::Find($AppPid,$null,'#32768')
     if($menuWindow -ne [IntPtr]::Zero){break}
   }
 }
 if($menuWindow -eq [IntPtr]::Zero){throw 'No native popup menu'}
 $menu=[GittyWindow]::SendMessageW($menuWindow,0x1e1,[IntPtr]::Zero,[IntPtr]::Zero)
 $items=@()
 for($i=0;$i -lt [GittyWindow]::GetMenuItemCount($menu);$i++) {
   $text=[Text.StringBuilder]::new(256)
   [void][GittyWindow]::GetMenuStringW($menu,[uint32]$i,$text,256,0x400)
   $items+=@{id=[GittyWindow]::GetMenuItemID($menu,$i);text=$text.ToString()}
 }
 [void][GittyWindow]::PostMessageW($tray,0x1f,[IntPtr]::Zero,[IntPtr]::Zero)
 $items | ConvertTo-Json -Compress
} elseif($Action -eq 'command') {
 [void][GittyWindow]::PostMessageW($tray,0x111,[IntPtr]$CommandId,[IntPtr]::Zero)
} elseif($Action -eq 'click') {
 [void][GittyWindow]::PostMessageW($tray,6002,[IntPtr]::Zero,[IntPtr]0x202)
} else {
 if($main -eq [IntPtr]::Zero){throw ('No main window: '+[GittyWindow]::Dump($AppPid))}
 $rect=[GittyWindow+Rect]::new(); [void][GittyWindow]::GetWindowRect($main,[ref]$rect)
 $monitor=[GittyWindow+Monitor]::new(); $monitor.Size=40
 [void][GittyWindow]::GetMonitorInfoW([GittyWindow]::MonitorFromWindow($main,2),[ref]$monitor)
 @{ main=$main.ToInt64();tray=$tray.ToInt64();visible=[GittyWindow]::IsWindowVisible($main);rect=$rect;work=$monitor.Work;dpi=[GittyWindow]::GetDpiForWindow($main)} | ConvertTo-Json -Compress
}

[void][GittyWindow]::SetThreadDpiAwarenessContext($previousDpi)

"""Windows desktop notifications, owned by the server's notification thread."""
import ctypes
import os
from ctypes import wintypes as W

class GUID(ctypes.Structure):
 _fields_=[('Data1',W.DWORD),('Data2',W.WORD),('Data3',W.WORD),('Data4',ctypes.c_ubyte*8)]
class NOTIFYICONDATA(ctypes.Structure):
 _fields_=[('cbSize',W.DWORD),('hWnd',W.HWND),('uID',W.UINT),('uFlags',W.UINT),('uCallbackMessage',W.UINT),('hIcon',W.HANDLE),('szTip',W.WCHAR*128),('dwState',W.DWORD),('dwStateMask',W.DWORD),('szInfo',W.WCHAR*256),('uTimeoutOrVersion',W.UINT),('szInfoTitle',W.WCHAR*64),('dwInfoFlags',W.DWORD),('guidItem',GUID),('hBalloonIcon',W.HANDLE)]
class WindowsDesktopNotifier:
 def __init__(self):self.window=None;self.data=None;self.user=None;self.shell=None
 def _ensure(self):
  if os.name!='nt':raise OSError('Desktop notifications require Windows.')
  if self.window:return
  self.user=ctypes.WinDLL('user32',use_last_error=True);self.shell=ctypes.WinDLL('shell32',use_last_error=True)
  self.user.CreateWindowExW.argtypes=[W.DWORD,W.LPCWSTR,W.LPCWSTR,W.DWORD,ctypes.c_int,ctypes.c_int,ctypes.c_int,ctypes.c_int,W.HWND,W.HMENU,W.HINSTANCE,W.LPVOID];self.user.CreateWindowExW.restype=W.HWND
  self.user.LoadIconW.argtypes=[W.HINSTANCE,ctypes.c_void_p];self.user.LoadIconW.restype=W.HANDLE
  self.user.DestroyWindow.argtypes=[W.HWND];self.user.DestroyWindow.restype=W.BOOL
  self.shell.Shell_NotifyIconW.argtypes=[W.DWORD,ctypes.POINTER(NOTIFYICONDATA)];self.shell.Shell_NotifyIconW.restype=W.BOOL
  self.user.PeekMessageW.argtypes=[ctypes.POINTER(W.MSG),W.HWND,W.UINT,W.UINT,W.UINT];self.user.PeekMessageW.restype=W.BOOL
  self.user.TranslateMessage.argtypes=[ctypes.POINTER(W.MSG)];self.user.DispatchMessageW.argtypes=[ctypes.POINTER(W.MSG)];self.user.DispatchMessageW.restype=ctypes.c_ssize_t
  self.window=self.user.CreateWindowExW(0,'STATIC','TradeTrace notifications',0,0,0,0,0,None,None,None,None)
  if not self.window:raise ctypes.WinError(ctypes.get_last_error())
  self.data=NOTIFYICONDATA();self.data.cbSize=ctypes.sizeof(self.data);self.data.hWnd=self.window;self.data.uID=1;self.data.uFlags=0x01|0x02|0x04;self.data.uCallbackMessage=0x8001;self.data.hIcon=self.user.LoadIconW(None,ctypes.c_void_p(32516));self.data.szTip='TradeTrace No Wick alerts'
  if not self.shell.Shell_NotifyIconW(0,ctypes.byref(self.data)):
   error=ctypes.get_last_error();self.close();raise OSError(error,'Cannot create the TradeTrace notification icon.')
  self.data.uTimeoutOrVersion=4;self.shell.Shell_NotifyIconW(4,ctypes.byref(self.data))
 def notify(self,title,message,desktop=True,sound=True):
  if desktop:
   self._ensure();self.data.uFlags=0x10;self.data.szInfoTitle=title[:63];self.data.szInfo=message[:255];self.data.dwInfoFlags=0x01|(0 if sound else 0x10)
   if not self.shell.Shell_NotifyIconW(1,ctypes.byref(self.data)):
    error=ctypes.get_last_error();self.close();raise OSError(error,'Windows rejected the desktop notification.')
  elif sound:
   if os.name!='nt':raise OSError('Computer sound requires Windows.')
   import winsound
   winsound.MessageBeep(winsound.MB_ICONASTERISK)
 def pump(self):
  if self.window:
   message=W.MSG()
   while self.user.PeekMessageW(ctypes.byref(message),None,0,0,1):self.user.TranslateMessage(ctypes.byref(message));self.user.DispatchMessageW(ctypes.byref(message))
 def close(self):
  if self.window:
   if self.data:self.shell.Shell_NotifyIconW(2,ctypes.byref(self.data))
   self.user.DestroyWindow(self.window)
  self.window=None;self.data=None

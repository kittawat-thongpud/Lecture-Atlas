package com.lectureatlas.prometheus;

import android.content.*;
import android.hardware.input.InputManager;
import android.os.*;
import android.view.*;
import android.webkit.WebView;
import java.util.Map;
import org.json.JSONObject;

/** Optional OEM input. Unavailable service always falls back to Android pointers. */
final class PenBridge implements ServiceConnection, InputManager.InputDeviceListener {
    private static final String OWNER="com.xiaomi.touchservice", API=OWNER+".pencilengine", ENGINE=API+".IPencilEngine";
    private static final int REGISTER=1, WITH_PACKAGE=4, RELEASE=2, ENABLE=3, GESTURES=2;
    private final Context context;
    private final WebView web;
    private final InputManager devices;
    private final Binder callback=new Binder();
    private IBinder service;
    private boolean bound,active,ready;
    PenBridge(Context context,WebView web){
        this.context=context; this.web=web; devices=context.getSystemService(InputManager.class);
        callback.attachInterface(null,API+".IPencilEngineCallback");
    }
    private void emit(String key){
        if(active&& (BuildConfig.ORIGIN+"/index.html").equals(web.getUrl()))
            web.evaluateJavascript("window.dispatchEvent(new CustomEvent('atlas-pen',{detail:"+JSONObject.quote(key)+"}))",null);
    }
    void update(){
        boolean has=false;
        for(int id:devices.getInputDeviceIds()){
            InputDevice d=devices.getInputDevice(id);
            if(d!=null&&d.supportsSource(InputDevice.SOURCE_STYLUS)){has=true;break;}
        }
        emit(has?"attached":"detached");
    }
    public void onInputDeviceAdded(int id){update();}
    public void onInputDeviceChanged(int id){update();}
    public void onInputDeviceRemoved(int id){update();}
    void start(){
        if(active)return;
        active=true;devices.registerInputDeviceListener(this,null);update();
        Intent i=new Intent().setComponent(new ComponentName(OWNER,API+".PencilEngineManagerService"));
        try{
            var info=context.getPackageManager().resolveService(i,0);
            if(info!=null&&(info.serviceInfo.applicationInfo.flags&android.content.pm.ApplicationInfo.FLAG_SYSTEM)!=0)
                bound=context.bindService(i,this,Context.BIND_AUTO_CREATE);
        }catch(RuntimeException ignored){bound=false;}
    }
    void stop(){
        active=false;devices.unregisterInputDeviceListener(this);disconnect();
        if(bound){context.unbindService(this);bound=false;}
    }
    private boolean request(int op,boolean enabled) throws RemoteException {
        Parcel args=Parcel.obtain(),reply=Parcel.obtain();
        try{
            args.writeInterfaceToken(ENGINE);
            if(op==REGISTER||op==WITH_PACKAGE)args.writeStrongBinder(callback);
            if(op==WITH_PACKAGE)args.writeString(context.getPackageName());
            if(op==ENABLE){args.writeInt(GESTURES);args.writeInt(enabled?1:0);}
            if(!service.transact(op,args,reply,0))return false;
            reply.readException();return op!=ENABLE||reply.readInt()==0;
        }finally{args.recycle();reply.recycle();}
    }
    public void onServiceConnected(ComponentName name,IBinder binder){
        if(!active||service!=null)return;
        try{
            if(!ENGINE.equals(binder.getInterfaceDescriptor()))return;
            service=binder;
            ready=(request(WITH_PACKAGE,true)||request(REGISTER,true))&&request(ENABLE,true);
            if(!ready)disconnect();
        }catch(Exception ex){disconnect();}
    }
    private void disconnect(){
        if(service!=null){
            if(ready)try{request(ENABLE,false);}catch(Exception ignored){}
            try{request(RELEASE,false);}catch(Exception ignored){}
        }
        ready=false;service=null;
    }
    public void onServiceDisconnected(ComponentName name){service=null;ready=false;}
    boolean key(KeyEvent e){
        InputDevice device=e.getDevice();
        if(!active||e.isFromSource(InputDevice.SOURCE_GAMEPAD)||e.isFromSource(InputDevice.SOURCE_JOYSTICK)
          ||device!=null&&(device.supportsSource(InputDevice.SOURCE_GAMEPAD)||device.supportsSource(InputDevice.SOURCE_JOYSTICK)))return false;
        boolean pen=e.isFromSource(InputDevice.SOURCE_STYLUS)||device!=null&&device.supportsSource(InputDevice.SOURCE_STYLUS);
        String op=switch(e.getKeyCode()){
            case KeyEvent.KEYCODE_F19 -> pen?"squeeze":null;
            case KeyEvent.KEYCODE_STYLUS_BUTTON_PRIMARY -> "primary";
            case KeyEvent.KEYCODE_STYLUS_BUTTON_SECONDARY -> "secondary";
            case KeyEvent.KEYCODE_BUTTON_7 -> ready?"squeeze":null;
            case KeyEvent.KEYCODE_BUTTON_8 -> ready?"doubleTap":null;
            case KeyEvent.KEYCODE_BUTTON_9 -> ready?"slideUp":null;
            case KeyEvent.KEYCODE_BUTTON_10 -> ready?"slideDown":null;
            default -> null;
        };
        if(op==null)return false;
        if(e.getAction()==KeyEvent.ACTION_DOWN&&!e.isCanceled()&&e.getRepeatCount()==0)emit(op);
        return true;
    }
}

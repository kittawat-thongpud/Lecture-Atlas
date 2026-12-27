using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using System.Collections.Generic;
using System.Security.Cryptography;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed class Atlas : Form {
    const int Refusal=21, Failure=22, Existing=23, MaxWire=8388608, TimeoutSeconds=60;
    static readonly string Origin="https://"+Identity.Origin;
    static readonly string Index=Origin+"/index.html";
    static readonly string Local=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    readonly WebView2 web=new WebView2 { Dock=DockStyle.Fill };
    readonly JavaScriptSerializer json=new JavaScriptSerializer { MaxJsonLength=MaxWire };
    readonly string dir, probe;
    readonly CancellationTokenSource done=new CancellationTokenSource();
    static int status;
    static string Canonical(string path) {
        if (String.IsNullOrWhiteSpace(path)||!Path.IsPathRooted(path)||path.StartsWith(@"\\")||path.Contains("~")||path.Substring(2).Contains(":"))
            throw new IOException("Unsupported profile path");
        string full=Path.GetFullPath(path);
        string root=Path.GetPathRoot(full);
        if(full.Length<=root.Length||root.Length!=3) throw new IOException("Unsafe profile root");
        string current=root;
        foreach(string part in full.Substring(root.Length).Split(Path.DirectorySeparatorChar)){
            if(part.Length==0)continue;
            if(part!=part.TrimEnd(' ','.'))throw new IOException("Ambiguous profile");
            current=Path.Combine(current,part);
            try{
                if((File.GetAttributes(current)&FileAttributes.ReparsePoint)!=0)throw new IOException("Link refused");
            }catch(FileNotFoundException){}catch(DirectoryNotFoundException){}
        }
        return current.TrimEnd('\\');
    }
    static void Check(string path,string other) {
        var a=path+@"\";var b=Canonical(other)+@"\";
        if(a.StartsWith(b,StringComparison.OrdinalIgnoreCase)||b.StartsWith(a,StringComparison.OrdinalIgnoreCase))throw new IOException("Overlapping profiles");
    }
    [STAThread] static int Main(string[] args) {
        string data,key;
        try {
            data=Canonical(Environment.GetEnvironmentVariable(Identity.Profile)??Path.Combine(Local,Identity.Product,"Workspace"));
            Check(data,Path.Combine(Local,"LectureBoard","Workspace"));
            string legacy=Environment.GetEnvironmentVariable("LECTURE_BOARD_DATA_DIR");
            if(!String.IsNullOrWhiteSpace(legacy))Check(data,legacy);
            using(var hasher=SHA256.Create())key=Identity.Prefix+BitConverter.ToString(hasher.ComputeHash(Encoding.UTF8.GetBytes(data.ToUpperInvariant()))).Replace("-","");
        } catch {return Refusal;}
        bool created;
        using(var single=new EventWaitHandle(false,EventResetMode.AutoReset,key,out created)){
            if(!created){single.Set();return Existing;}
            Directory.CreateDirectory(data);
            var probe=args.Length==1&&(args[0]=="--test-write"||args[0]=="--test-read")?args[0]:null;
            if(probe!=null&&!File.Exists(Path.Combine(data,".disposable-host-probe")))return Refusal;
            Application.EnableVisualStyles();
            using(var form=new Atlas(data,probe)){
                var wait=ThreadPool.RegisterWaitForSingleObject(single,(s,t)=>{
                    if(!form.IsDisposed&&form.IsHandleCreated)form.BeginInvoke(new Action(()=>{form.WindowState=FormWindowState.Normal;form.Activate();}));
                },null,Timeout.Infinite,false);
                try {Application.Run(form);}finally{wait.Unregister(null);}
            }
        }
        return status;
    }
    Atlas(string data,string test){
        dir=data;probe=test;
        Text=Identity.Title;
        WindowState=FormWindowState.Maximized;
        if(test!=null){Opacity=0;ShowInTaskbar=false;WindowState=FormWindowState.Normal;Width=960;Height=720;}
        Controls.Add(web);
        Shown+=Start;
        FormClosed+=(s,e)=>done.Cancel();
    }
    async void Start(object sender,EventArgs args){
        try {
            if(probe!=null)Watch();
            var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(dir,"WebView2"));
            await web.EnsureCoreWebView2Async(env);
            var c=web.CoreWebView2;
            c.Settings.AreDevToolsEnabled=false;
            c.Settings.AreDefaultContextMenusEnabled=false;
            c.SetVirtualHostNameToFolderMapping(Identity.Origin,Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"site"),CoreWebView2HostResourceAccessKind.DenyCors);
            c.NavigationStarting+=(s,e)=>e.Cancel=e.Uri!=Index;
            c.NewWindowRequested+=(s,e)=>e.Handled=true;
            c.WebMessageReceived+=Message;
            if(probe=="--test-write")c.NavigationCompleted+=async(s,e)=>{
                if(e.IsSuccess)await c.ExecuteScriptAsync(@"(async()=>{
                    const frames=(await import('/L1/scheduler.js')).browserFrames(window);
                    for(let n=0;n<120;n++){
                        await new Promise(ok=>frames.reserve(ok));
                        if(document.querySelector('.lui-ink'))return;
                        const create=document.querySelector('#panel[open] [data-do=create][data-id=Canvas]');
                        const form=document.querySelector('#panel[open] [name=name]');
                        if(form){form.form.requestSubmit();return;}
                        if(create)create.click();
                        else if(document.querySelector('#lookup'))document.querySelector('[data-do=new]').click();
                    }
                })()");
            };
            c.NavigationCompleted+=(s,e)=>{if(!e.IsSuccess)Fail(e.WebErrorStatus.ToString());};
            c.Navigate(Index);
        }catch(Exception e){Fail(e.ToString());}
    }
    async void Watch(){
        try{await System.Threading.Tasks.Task.Delay(TimeSpan.FromSeconds(TimeoutSeconds),done.Token);Fail("Host timeout");}
        catch(OperationCanceledException){}
    }
    void Fail(string why){
        status=Failure;File.WriteAllText(Path.Combine(dir,"launch-error.log"),why);Close();
    }
    async void Message(object sender,CoreWebView2WebMessageReceivedEventArgs e){
        if(e.Source!=Index)return;
        try{
            string wire=e.TryGetWebMessageAsString();
            if(wire.Length>MaxWire)return;
            var q=json.Deserialize<Dictionary<string,object>>(wire);
            if(Convert.ToInt32(q["protocol"])!=Identity.Protocol)return;
            string op=(string)q["op"],result="",state="ok";
            var payload=q["payload"] as Dictionary<string,object>;
            switch(op){
                case "capabilities":result="windows";break;
                case "metrics":result=GC.GetTotalMemory(false).ToString();break;
                case "pen":result="pointer-events";break;
                case "clipboard.read":
                case "clipboard.write":
                    if((string)payload["mime"]!="text/plain"){state="unsupported";break;}
                    if(op=="clipboard.read")result=Clipboard.GetText();
                    else Clipboard.SetText((string)payload["text"]);
                    break;
                case "file.export":
                    if(probe!=null)result=Path.Combine(dir,"export.png");
                    else using(var save=new SaveFileDialog{FileName="Canvas.png",Filter="PNG|*.png"}){
                        if(save.ShowDialog(this)!=DialogResult.OK){state="cancelled";break;}
                        result=save.FileName;
                    }
                    var png=Convert.FromBase64String((string)payload["content"]);
                    await System.Threading.Tasks.Task.Run(()=>File.WriteAllBytes(result,png));break;
                case "print":web.CoreWebView2.ShowPrintUI();break;
                default:state="unsupported";break;
            }
            q.Remove("payload");q["status"]=state;q["data"]=result;
            web.CoreWebView2.PostWebMessageAsString(json.Serialize(q));
            if(probe!=null&&op=="capabilities"){
                var mode=probe=="--test-write"?"write":"read";
                await web.CoreWebView2.ExecuteScriptAsync(@"(async()=>{
                  const ink=document.querySelector('.lui-ink');
                  const layer=document.querySelector('[data-layer=committed]');
                  if('"+mode+@"'==='write'){
                    for(const [name,x] of [['down',300],['move',350],['up',400]])
                      ink.dispatchEvent(new PointerEvent('pointer'+name,{bubbles:true,clientX:x,clientY:340,pointerId:5,pointerType:'pen',pressure:.6,buttons:name==='up'?0:1,button:0}));
                  }
                  const check=()=>{
                    const a=layer.getContext('2d').getImageData(0,0,layer.width,layer.height).data;
                    return a.some((x,i)=>i%4===3&&x>0);
                  };
                  const port=(await import('/L1/scheduler.js')).browserFrames(window);
                  for(let n=0;n<120&&!check();n++)await new Promise(ok=>port.reserve(ok));
                  if(!check())return;
                  // The managed editor has no bookmark trigger. Exercise the
                  // native PNG bridge directly after the committed ink is visible.
                  const png=Array.from(document.querySelectorAll('.studio .reader button')).find(b=>b.textContent==='Export PNG');
                  if(!png)throw new Error('PNG export action missing');
                  png.click();
                })()");
            }
            if(probe!=null&&op=="file.export"){
                File.WriteAllText(Path.Combine(dir,probe+".json"),json.Serialize(new{origin=e.Source,bytes=new FileInfo(result).Length,profile=dir,version=Identity.Title}));
                Close();
            }
        }catch(Exception err){if(probe!=null)Fail(err.ToString());}
    }
}

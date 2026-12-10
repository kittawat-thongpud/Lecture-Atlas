using System;
using System.Drawing;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class WorkspaceWindow : Form
{
    private const string AppOrigin = "https://lecture.local";
    private const string ArchiveAction = "https://lecture.invalid/archive";
    private readonly WebView2 browser = new WebView2();
    private readonly string assets;
    private readonly string profile;
    private readonly bool hasArchive;

    private WorkspaceWindow(string assets, string profile, bool hasArchive)
    {
        this.assets = assets;
        this.profile = profile;
        this.hasArchive = hasArchive;
        Text = "Lecture Atlas";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(1180, 820);
        MinimumSize = new Size(420, 400);
        BackColor = Color.FromArgb(37, 36, 49);
        browser.DefaultBackgroundColor = BackColor;
        browser.Dock = DockStyle.Fill;
        Controls.Add(browser);
        Shown += async delegate { await StartBrowser(); };
    }

    private async Task StartBrowser()
    {
        try
        {
            var environment = await CoreWebView2Environment.CreateAsync(null, profile);
            await browser.EnsureCoreWebView2Async(environment);
            var web = browser.CoreWebView2;
            web.SetVirtualHostNameToFolderMapping("lecture.local", assets, CoreWebView2HostResourceAccessKind.Deny);
            web.Settings.IsStatusBarEnabled = false;
            web.PermissionRequested += (sender, e) =>
            {
                if (e.PermissionKind == CoreWebView2PermissionKind.ClipboardRead &&
                    new Uri(e.Uri).GetLeftPart(UriPartial.Authority) == AppOrigin && e.IsUserInitiated)
                    e.State = CoreWebView2PermissionState.Allow;
            };
            web.DownloadStarting += SaveDocument;
            web.NewWindowRequested += (sender, e) =>
            {
                // WebView2 delegates popup blocking to the host. Let the browser open web links the user selects.
                Uri target;
                bool webLink = Uri.TryCreate(e.Uri, UriKind.Absolute, out target) &&
                    (target.Scheme == Uri.UriSchemeHttps || target.Scheme == Uri.UriSchemeHttp);
                e.Handled = !e.IsUserInitiated || !webLink || target.GetLeftPart(UriPartial.Authority) == AppOrigin;
            };
            web.NavigationStarting += async (sender, e) =>
            {
                var target = new Uri(e.Uri);
                if (target.GetLeftPart(UriPartial.Authority) == AppOrigin) return;
                e.Cancel = true;
                if (hasArchive && e.IsUserInitiated && e.Uri == ArchiveAction)
                {
                    Enabled = false;
                    Console.WriteLine("OPEN_ARCHIVE");
                    Console.Out.Flush();
                    await Task.Run(() => Console.ReadLine());
                    if (!IsDisposed) { Enabled = true; Activate(); }
                }
            };
            web.Navigate(AppOrigin + "/index.html" + (hasArchive ? "?archive=1" : ""));
        }
        catch (Exception error)
        {
            MessageBox.Show(this, "Lecture Atlas could not open its workspace. Check that Microsoft Edge WebView2 Runtime is installed.\n\n" + error.Message,
                Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    private void SaveDocument(object sender, CoreWebView2DownloadStartingEventArgs e)
    {
        // Other downloads (including authored HTML) retain WebView2's normal behavior.
        if (!e.DownloadOperation.Uri.StartsWith("blob:" + AppOrigin + "/", StringComparison.Ordinal)) return;
        var deferral = e.GetDeferral();
        BeginInvoke((Action)delegate {
            try
            {
                e.Handled = true;
                using (var picker = new SaveFileDialog())
                {
                    picker.FileName = Path.GetFileName(e.ResultFilePath);
                    var extension = Path.GetExtension(picker.FileName);
                    picker.Filter = string.IsNullOrEmpty(extension) ? "All files|*.*" :
                        extension.Substring(1).ToUpperInvariant() + " files|*" + extension + "|All files|*.*";
                    if (picker.ShowDialog(this) == DialogResult.OK) e.ResultFilePath = picker.FileName;
                    else e.Cancel = true;
                }
            }
            catch (Exception) { e.Cancel = true; }
            finally { deferral.Complete(); }
        });
    }

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length != 3 || !File.Exists(Path.Combine(args[0], "index.html"))) return 1;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        // A second editor with stale Canvas state could overwrite the first window's notebook.
        var directory = Path.GetFullPath(args[1]).ToUpperInvariant();
        string key;
        using (var sha = SHA256.Create())
            key = "LectureBoard-" + BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(directory)));
        bool firstWindow;
        using (var focus = new EventWaitHandle(false, EventResetMode.AutoReset, key, out firstWindow))
        {
            if (!firstWindow) { focus.Set(); return 0; }
            using (var window = new WorkspaceWindow(args[0], args[1], args[2] == "archive"))
            {
                RegisteredWaitHandle listener = null;
                window.Load += delegate {
                    listener = ThreadPool.RegisterWaitForSingleObject(focus, (state, timeout) => {
                        if (window.IsDisposed || !window.IsHandleCreated) return;
                        window.BeginInvoke((Action)delegate {
                            if (window.WindowState == FormWindowState.Minimized) window.WindowState = FormWindowState.Normal;
                            window.Activate();
                        });
                    }, null, Timeout.Infinite, false);
                };
                try { Application.Run(window); }
                finally { if (listener != null) listener.Unregister(null); }
            }
        }
        return 0;
    }
}

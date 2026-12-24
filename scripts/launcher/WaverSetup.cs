// Installateur de Waver : release\Waver-Setup.exe.
//
// Pour tout le monde, sans Node.js ni droits administrateur : un double-clic, « Installer », c'est fini.
// Le programme (icône Waver) porte, collé à sa fin, le même paquet que Waver.exe (WaverPack.cs). Il installe Waver
// dans %LOCALAPPDATA%\Programs\Waver, crée les raccourcis (menu Démarrer, Bureau au choix) avec l'identifiant
// d'application de Waver (épinglage à la barre des tâches correct) et l'inscrit dans « Applications installées »
// de Windows. Relancé sur une installation existante, il la met à jour (Waver ouvert est fermé proprement, après
// accord). Les données de Waver (%APPDATA%\Waver) ne sont jamais touchées, ni ici ni à la désinstallation.
//
// Le désinstalleur (« Uninstall Waver.exe » dans le dossier d'installation) est ce même programme sans le paquet.
// Options : /quiet (sans fenêtre), /nodesktop (pas de raccourci sur le Bureau), /uninstall,
// /relaunch (avec /quiet : rouvre Waver une fois installé — utilisé par la mise à jour automatique).
// Essais : WAVER_SETUP_SANDBOX=<dossier> place tout (Waver, raccourcis, inscription) dans ce dossier, pas dans le
// système ; WAVER_SETUP_LOG=<fichier> y écrit les erreurs du mode /quiet.
// Assemblé par scripts/build-exe.mjs avec le csc.exe du .NET Framework livré avec Windows (C# 5).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class WaverSetup
{
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    [STAThread]
    static int Main(string[] args)
    {
        var o = new Options(args);
        Lang.Init();
        string self = Application.ExecutablePath;
        try
        {
            Pack pack = o.Uninstall ? null : Pack.TryOpen(self);
            if (pack == null) return Setup.Uninstall(o);
            using (var gate = new Mutex(false, "Local\\WaverSetup"))
            {
                bool mine;
                try { mine = gate.WaitOne(o.Quiet ? 120000 : 0); } catch (AbandonedMutexException) { mine = true; }
                if (!mine) return 2; // un autre installateur est déjà ouvert
                try
                {
                    if (o.Quiet) { Setup.Install(pack, o.Desktop, null, null); if (o.Relaunch) { try { Setup.Launch(); } catch { } } return 0; }
                    SetProcessDPIAware();
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    Application.Run(new SetupForm(pack, o));
                    return 0;
                }
                finally { gate.ReleaseMutex(); }
            }
        }
        catch (OperationCanceledException) { return 2; }
        catch (Exception e)
        {
            Setup.Log(e.ToString());
            if (!o.Quiet) MessageBox.Show(Lang.T("L’installation n’a pas abouti :", "Installation failed:", "Установка не удалась:") + "\n\n" + e.Message,
                "Waver", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}

sealed class Options
{
    public bool Quiet, Desktop = true, Uninstall, FromTemp, Relaunch;
    public Options(string[] args)
    {
        foreach (string raw in args)
        {
            string a = raw.TrimStart('/', '-').ToLowerInvariant();
            if (a == "quiet" || a == "s" || a == "silent") Quiet = true;
            else if (a == "nodesktop") Desktop = false;
            else if (a == "uninstall") Uninstall = true;
            else if (a == "temp") FromTemp = true;
            else if (a == "relaunch") Relaunch = true;
        }
    }
}

// Français, anglais ou russe selon la langue de Windows (comme Waver au premier lancement)
static class Lang
{
    static string id = "en";
    public static void Init()
    {
        string l = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName;
        id = l == "fr" ? "fr" : (l == "ru" || l == "uk" || l == "be" || l == "kk") ? "ru" : "en";
    }
    public static string T(string fr, string en, string ru) { return id == "fr" ? fr : id == "ru" ? ru : en; }
}

// Emplacements : le système, ou le bac à sable des essais
static class Where
{
    static readonly string Sandbox = Environment.GetEnvironmentVariable("WAVER_SETUP_SANDBOX");
    public static bool Test { get { return !string.IsNullOrEmpty(Sandbox); } }
    public const string Exe = "Waver.exe", Uninstaller = "Uninstall Waver.exe";
    const string Key = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Waver";

    static string Local { get { return Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData); } }
    public static string Dir { get { return Test ? Path.Combine(Sandbox, "Programs", "Waver") : Path.Combine(Local, "Programs", "Waver"); } }
    public static string StartMenu
    {
        get { return Path.Combine(Test ? Path.Combine(Sandbox, "StartMenu") : Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Waver.lnk"); }
    }
    public static string Desktop
    {
        get { return Path.Combine(Test ? Path.Combine(Sandbox, "Desktop") : Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Waver.lnk"); }
    }
    // chemin lisible : %LOCALAPPDATA%\Programs\Waver
    public static string Pretty(string p)
    {
        return !Test && p.StartsWith(Local, StringComparison.OrdinalIgnoreCase) ? "%LOCALAPPDATA%" + p.Substring(Local.Length) : p;
    }

    // Inscription dans « Applications installées » (en essai : un fichier texte dans le bac à sable)
    static string Fake { get { return Path.Combine(Sandbox, "registre.txt"); } }
    public static void Register(IDictionary<string, object> values)
    {
        if (Test)
        {
            var sb = new StringBuilder();
            foreach (var kv in values) sb.Append(kv.Key).Append('=').Append(kv.Value).Append('\n');
            File.WriteAllText(Fake, sb.ToString(), Encoding.UTF8);
            return;
        }
        using (var k = Registry.CurrentUser.CreateSubKey(Key))
            foreach (var kv in values)
                k.SetValue(kv.Key, kv.Value, kv.Value is int ? RegistryValueKind.DWord : RegistryValueKind.String);
    }
    public static string Registered(string name)
    {
        if (Test)
        {
            if (!File.Exists(Fake)) return null;
            foreach (string line in File.ReadAllLines(Fake, Encoding.UTF8))
                if (line.StartsWith(name + "=", StringComparison.Ordinal)) return line.Substring(name.Length + 1);
            return null;
        }
        using (var k = Registry.CurrentUser.OpenSubKey(Key))
        {
            object v = k == null ? null : k.GetValue(name);
            return v == null ? null : v.ToString();
        }
    }
    public static void Unregister()
    {
        if (Test) { if (File.Exists(Fake)) File.Delete(Fake); return; }
        Registry.CurrentUser.DeleteSubKeyTree(Key, false);
    }

    // Liens waver:// : clé écrite par Waver (src/main/links.js). Retirée seulement si elle lance ce Waver-ci.
    public static void RemoveLinks(string dir)
    {
        if (Test) return;
        const string key = @"Software\Classes\waver";
        using (var k = Registry.CurrentUser.OpenSubKey(key + @"\shell\open\command"))
        {
            object v = k == null ? null : k.GetValue("");
            if (v == null || v.ToString().IndexOf(dir, StringComparison.OrdinalIgnoreCase) < 0) return;
        }
        Registry.CurrentUser.DeleteSubKeyTree(key, false);
    }

    // Réglage « Lancer Waver au démarrage » : valeur écrite par Waver (src/main/lifecycle.js) sous …\Run, nommée
    // d'après son AppUserModelId. Retirée seulement si elle lance ce Waver-ci (pas la version portable).
    public static void RemoveStartup(string dir, string name)
    {
        if (Test) return;
        using (var k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
        {
            object v = k == null ? null : k.GetValue(name);
            if (v == null || v.ToString().IndexOf(dir, StringComparison.OrdinalIgnoreCase) < 0) return;
            k.DeleteValue(name, false);
        }
        using (var k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run", true))
            if (k != null) k.DeleteValue(name, false);
    }
}

static class Setup
{
    public const string AppId = "app.rain.player"; // le même que src/main/window.js
    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int processId);

    public static string Version()
    {
        var a = (AssemblyInformationalVersionAttribute[])Assembly.GetExecutingAssembly()
            .GetCustomAttributes(typeof(AssemblyInformationalVersionAttribute), false);
        return a.Length > 0 ? a[0].InformationalVersion : "";
    }

    public static bool Installed { get { return File.Exists(Path.Combine(Where.Dir, Where.Exe)); } }

    // Décompression à côté (Waver.nouveau), puis échange avec l'ancienne version : Waver n'est jamais à moitié installé
    public static void Install(Pack pack, bool desktop, Action<double> progress, Func<bool> askClose)
    {
        if (progress == null) progress = delegate { };
        string dir = Where.Dir, fresh = dir + ".nouveau", old = dir + ".ancien";
        Directory.CreateDirectory(Path.GetDirectoryName(dir));
        Remove(fresh);
        TryRemove(old);
        pack.ExtractTo(fresh, p => progress(p * 0.95));
        pack.CopyProgramTo(Path.Combine(fresh, Where.Uninstaller));
        if (Directory.Exists(dir))
        {
            if (!CloseWaver(dir, askClose)) { TryRemove(fresh); throw new OperationCanceledException(); }
            Move(dir, old);
        }
        try { Move(fresh, dir); }
        catch { if (Directory.Exists(old) && !Directory.Exists(dir)) Move(old, dir); throw; }
        TryRemove(old);
        progress(0.97);

        string exe = Path.Combine(dir, Where.Exe);
        Shortcut.Create(Where.StartMenu, exe, dir, AppId);
        if (desktop) Shortcut.Create(Where.Desktop, exe, dir, AppId);
        else DeleteShortcut(Where.Desktop, dir);
        var reg = new Dictionary<string, object>();
        reg["DisplayName"] = "Waver";
        reg["DisplayVersion"] = Version();
        reg["Publisher"] = "Waver contributors";
        reg["DisplayIcon"] = exe + ",0";
        reg["InstallLocation"] = dir;
        reg["UninstallString"] = "\"" + Path.Combine(dir, Where.Uninstaller) + "\" /uninstall";
        reg["QuietUninstallString"] = "\"" + Path.Combine(dir, Where.Uninstaller) + "\" /uninstall /quiet";
        reg["NoModify"] = 1;
        reg["NoRepair"] = 1;
        reg["EstimatedSize"] = (int)Math.Min(int.MaxValue, pack.Total / 1024);
        reg["InstallDate"] = DateTime.Now.ToString("yyyyMMdd", CultureInfo.InvariantCulture);
        reg["WaverBuild"] = pack.Id;
        Where.Register(reg);
        progress(1);
    }

    public static void Launch()
    {
        string exe = Path.Combine(Where.Dir, Where.Exe);
        var psi = new ProcessStartInfo(exe);
        psi.UseShellExecute = false;
        psi.WorkingDirectory = Where.Dir;
        AllowSetForegroundWindow(-1);
        Process.Start(psi);
    }

    // Désinstallation. Le désinstalleur vit dans le dossier à supprimer : il se copie d'abord dans %TEMP%,
    // relance cette copie, qui fait le travail puis s'efface.
    public static int Uninstall(Options o)
    {
        string self = Application.ExecutablePath, dir = Where.Dir;
        if (!o.FromTemp)
        {
            if (!o.Quiet && MessageBox.Show(Lang.T(
                    "Désinstaller Waver ?\n\nTa musique, tes playlists et tes réglages sont gardés (dossier %APPDATA%\\Waver).",
                    "Uninstall Waver?\n\nYour music, playlists and settings are kept (%APPDATA%\\Waver folder).",
                    "Удалить Waver?\n\nМузыка, плейлисты и настройки сохранятся (папка %APPDATA%\\Waver)."),
                    "Waver", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return 2;
            if (Inside(self, dir))
            {
                string tmp = Path.Combine(Path.GetTempPath(), "WaverUninstall-" + DateTime.Now.Ticks + ".exe");
                File.Copy(self, tmp, true);
                var psi = new ProcessStartInfo(tmp, "/uninstall /temp" + (o.Quiet ? " /quiet" : ""));
                psi.UseShellExecute = false;
                psi.WorkingDirectory = Path.GetTempPath();
                Process.Start(psi);
                return 0;
            }
        }
        try
        {
            CloseWaver(dir, null);
            DeleteShortcut(Where.StartMenu, dir);
            DeleteShortcut(Where.Desktop, dir);
            Where.Unregister();
            Where.RemoveStartup(dir, AppId);
            Where.RemoveLinks(dir);
            Remove(dir);
            if (!o.Quiet) MessageBox.Show(Lang.T("Waver a été désinstallé.", "Waver has been uninstalled.", "Waver удалён."),
                "Waver", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 0;
        }
        catch (Exception e)
        {
            Log(e.ToString());
            if (!o.Quiet) MessageBox.Show(Lang.T("La désinstallation n’a pas abouti :", "Uninstall failed:", "Удаление не удалось:") + "\n\n" + e.Message,
                "Waver", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        finally
        {
            if (o.FromTemp) SelfDelete(self);
        }
    }

    static void SelfDelete(string file)
    {
        try
        {
            var psi = new ProcessStartInfo("cmd.exe", "/d /c ping 127.0.0.1 -n 3 >nul & del /f /q \"" + file + "\"");
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            Process.Start(psi);
        }
        catch { }
    }

    static bool Inside(string file, string dir)
    {
        string d = Path.GetFullPath(dir).TrimEnd('\\') + "\\";
        return Path.GetFullPath(file).StartsWith(d, StringComparison.OrdinalIgnoreCase);
    }

    // Waver ouvert depuis ce dossier : fermé proprement (comme avec la croix), après accord si on peut demander
    public static bool CloseWaver(string dir, Func<bool> ask)
    {
        var running = new List<Process>();
        foreach (var p in Process.GetProcessesByName("Waver"))
        {
            bool mine = false;
            try { mine = Inside(p.MainModule.FileName, dir); } catch { }
            if (mine) running.Add(p); else p.Dispose();
        }
        if (running.Count == 0) return true;
        if (ask != null && !ask()) return false;
        foreach (var p in running) { try { if (p.MainWindowHandle != IntPtr.Zero) p.CloseMainWindow(); } catch { } }
        DateTime until = DateTime.Now.AddSeconds(10);
        foreach (var p in running)
        {
            try
            {
                int ms = (int)Math.Max(0, (until - DateTime.Now).TotalMilliseconds);
                if (!p.WaitForExit(ms)) p.Kill();
                p.WaitForExit(3000);
            }
            catch { }
        }
        Thread.Sleep(400); // les fichiers se libèrent
        return true;
    }

    static void DeleteShortcut(string lnk, string dir)
    {
        string target = Shortcut.Target(lnk);
        if (target != null && Inside(target, dir)) { try { File.Delete(lnk); } catch { } }
    }

    // l'antivirus peut tenir un fichier tout juste écrit quelques instants : on réessaie
    static void Move(string from, string to)
    {
        for (int i = 0; ; i++)
        {
            try { Directory.Move(from, to); return; }
            catch (IOException) { if (i >= 24) throw; Thread.Sleep(250); }
            catch (UnauthorizedAccessException) { if (i >= 24) throw; Thread.Sleep(250); }
        }
    }
    public static void Remove(string dir)
    {
        for (int i = 0; Directory.Exists(dir); i++)
        {
            try { Directory.Delete(dir, true); }
            catch (IOException) { if (i >= 24) throw; Thread.Sleep(250); }
            catch (UnauthorizedAccessException) { if (i >= 24) throw; Thread.Sleep(250); }
        }
    }
    static void TryRemove(string dir) { try { Remove(dir); } catch { } }

    public static void Log(string msg)
    {
        string f = Environment.GetEnvironmentVariable("WAVER_SETUP_LOG");
        if (string.IsNullOrEmpty(f)) return;
        try { File.AppendAllText(f, DateTime.Now.ToString("HH:mm:ss ") + msg + "\n", Encoding.UTF8); } catch { }
    }
}

// ---------- Raccourcis Windows (.lnk) avec l'identifiant d'application de Waver ----------
static class Shortcut
{
    [ComImport, Guid("00021401-0000-0000-C000-000000000046")] class CShellLink { }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
    interface IShellLinkW
    {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder file, int max, IntPtr data, uint flags);
        void GetIDList(out IntPtr idl);
        void SetIDList(IntPtr idl);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder name, int max);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string name);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder dir, int max);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string dir);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder args, int max);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string args);
        void GetHotkey(out short key);
        void SetHotkey(short key);
        void GetShowCmd(out int cmd);
        void SetShowCmd(int cmd);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int max, out int index);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string path, int index);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path, uint reserved);
        void Resolve(IntPtr hwnd, uint flags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string file);
    }

    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    struct PropertyKey { public Guid Format; public uint Id; }

    // PROPVARIANT : 16 octets en 32 bits, 24 en 64 bits
    [StructLayout(LayoutKind.Sequential)]
    struct PropVariant { public ushort Type; ushort r1, r2, r3; public IntPtr Value; IntPtr extra; }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
    interface IPropertyStore
    {
        [PreserveSig] int GetCount(out uint count);
        [PreserveSig] int GetAt(uint index, out PropertyKey key);
        [PreserveSig] int GetValue(ref PropertyKey key, out PropVariant value);
        [PreserveSig] int SetValue(ref PropertyKey key, ref PropVariant value);
        [PreserveSig] int Commit();
    }

    public static void Create(string lnk, string target, string workDir, string appId)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(lnk));
        object obj = new CShellLink();
        try
        {
            var link = (IShellLinkW)obj;
            link.SetPath(target);
            link.SetWorkingDirectory(workDir);
            link.SetIconLocation(target, 0);
            link.SetDescription("Waver");
            // System.AppUserModel.ID : Windows relie la fenêtre de Waver à ce raccourci (épinglage, regroupement)
            var store = (IPropertyStore)obj;
            var key = new PropertyKey { Format = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), Id = 5 };
            var v = new PropVariant { Type = 31 /* VT_LPWSTR */, Value = Marshal.StringToCoTaskMemUni(appId) };
            try
            {
                Marshal.ThrowExceptionForHR(store.SetValue(ref key, ref v));
                Marshal.ThrowExceptionForHR(store.Commit());
            }
            finally { Marshal.FreeCoTaskMem(v.Value); }
            ((IPersistFile)obj).Save(lnk, true);
        }
        finally { Marshal.ReleaseComObject(obj); }
    }

    public static string Target(string lnk)
    {
        if (!File.Exists(lnk)) return null;
        object obj = new CShellLink();
        try
        {
            ((IPersistFile)obj).Load(lnk, 0);
            var sb = new StringBuilder(1024);
            ((IShellLinkW)obj).GetPath(sb, sb.Capacity, IntPtr.Zero, 0);
            return sb.ToString();
        }
        catch { return null; }
        finally { Marshal.ReleaseComObject(obj); }
    }
}

// ---------- Fenêtre d'installation ----------
sealed class SetupForm : Form
{
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr w, IntPtr l);

    enum Stage { Ready, Busy, Done }

    static readonly Color Bg = Color.FromArgb(12, 13, 15), Text1 = Color.FromArgb(242, 242, 243),
        Text2 = Color.FromArgb(164, 165, 170), Text3 = Color.FromArgb(115, 118, 126),
        Accent = Color.FromArgb(63, 123, 255), AccentHi = Color.FromArgb(93, 144, 255);
    // la houle (comme la pochette du Daily Mix 1 et l'écran de bienvenue de Waver) : de la vague lointaine à la proche
    static readonly Color[] Waves = { Color.FromArgb(92, 157, 255), Color.FromArgb(58, 120, 240), Color.FromArgb(37, 89, 210), Color.FromArgb(23, 63, 166), Color.FromArgb(11, 36, 106) };
    const int W = 640, H = 390, SEA = 352; // la mer occupe la droite de la fenêtre, à partir de SEA

    readonly Pack pack;
    readonly string version;
    readonly bool update;
    readonly float k;
    readonly Font fBrand, fKicker, fTitle, fSub, fSmall, fButton;
    readonly Image mark;
    double level; // hauteur de l'eau, de 0 à 1 : elle monte avec l'installation
    readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    readonly Stopwatch clock = Stopwatch.StartNew();
    Stage stage = Stage.Ready;
    bool desktop;
    double progress, shownAt;
    string hover;

    public SetupForm(Pack pack, Options o)
    {
        this.pack = pack;
        version = Setup.Version();
        update = Setup.Installed;
        desktop = o.Desktop && (!update || File.Exists(Where.Desktop));
        using (var g = Graphics.FromHwnd(IntPtr.Zero)) k = g.DpiX / 96f;

        Text = "Waver";
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(S(W), S(H));
        BackColor = Bg;
        DoubleBuffered = true;
        KeyPreview = true;

        fBrand = new Font("Segoe UI Semibold", 11f);
        fKicker = new Font("Segoe UI Semibold", 8f);
        fTitle = Pick("Segoe UI Black", FontStyle.Regular, "Segoe UI", FontStyle.Bold, 40f);
        fSub = new Font("Segoe UI", 10f);
        fSmall = new Font("Segoe UI", 8.5f);
        fButton = new Font("Segoe UI Semibold", 10.5f);
        try
        {
            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("waver-icon.png"))
                if (s != null) mark = Image.FromStream(s);
        }
        catch { }

        timer.Interval = 33;
        timer.Tick += (s, e) => Invalidate();
        timer.Start();
    }

    // la première police installée (Segoe UI Black n'existe qu'en un seul style, déjà très gras)
    static Font Pick(string name, FontStyle style, string fallback, FontStyle fallbackStyle, float size)
    {
        var f = new Font(name, size, style);
        if (string.Equals(f.Name, name, StringComparison.OrdinalIgnoreCase)) return f;
        f.Dispose();
        return new Font(fallback, size, fallbackStyle);
    }

    int S(float v) { return (int)Math.Round(v * k); }
    Rectangle R(float x, float y, float w, float h) { return new Rectangle(S(x), S(y), S(w), S(h)); }

    protected override CreateParams CreateParams
    {
        get { var p = base.CreateParams; p.ClassStyle |= 0x20000; /* CS_DROPSHADOW */ return p; }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        try { int round = 2; DwmSetWindowAttribute(Handle, 33, ref round, 4); } catch { } // coins arrondis (Windows 11)
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (stage == Stage.Busy) { e.Cancel = true; return; }
        timer.Stop();
        base.OnFormClosing(e);
    }

    // ---- zones cliquables ----
    Rectangle CloseBox { get { return R(W - 50, 10, 38, 34); } }
    Rectangle CheckArea { get { return R(44, 244, 280, 22); } }
    Rectangle Primary { get { return R(44, 286, 168, 44); } }
    Rectangle Secondary { get { return R(222, 286, 104, 44); } }

    string HitTest(Point p)
    {
        if (CloseBox.Contains(p) && stage != Stage.Busy) return "close";
        if (stage == Stage.Ready && CheckArea.Contains(p)) return "check";
        if (stage != Stage.Busy && Primary.Contains(p)) return "primary";
        if (stage == Stage.Done && Secondary.Contains(p)) return "secondary";
        return null;
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        string h = HitTest(e.Location);
        if (h != hover) { hover = h; Cursor = h != null ? Cursors.Hand : Cursors.Default; Invalidate(); }
    }

    protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); hover = null; Cursor = Cursors.Default; }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        if (e.Button != MouseButtons.Left || HitTest(e.Location) != null) return;
        ReleaseCapture(); // déplacer la fenêtre en la tirant n'importe où
        SendMessage(Handle, 0xA1, (IntPtr)2, IntPtr.Zero);
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        base.OnMouseUp(e);
        if (e.Button == MouseButtons.Left) Act(HitTest(e.Location));
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.KeyCode == Keys.Enter) Act("primary");
        else if (e.KeyCode == Keys.Escape) Act(stage == Stage.Done ? "secondary" : "close");
        else if (e.KeyCode == Keys.Space && stage == Stage.Ready) Act("check");
    }

    void Act(string what)
    {
        if (what == null) return;
        if (what == "close" && stage != Stage.Busy) Close();
        else if (what == "check" && stage == Stage.Ready) { desktop = !desktop; Invalidate(); }
        else if (what == "primary" && stage == Stage.Ready) Start();
        else if (what == "primary" && stage == Stage.Done) { try { Setup.Launch(); } catch { } Close(); }
        else if (what == "secondary" && stage == Stage.Done) Close();
    }

    void Start()
    {
        stage = Stage.Busy;
        progress = 0;
        hover = null;
        Cursor = Cursors.Default;
        Exception error = null;
        bool cancelled = false;
        Func<bool> ask = () => (bool)Invoke(new Func<bool>(() => MessageBox.Show(this,
            Lang.T("Waver est ouvert. Le fermer pour faire la mise à jour ?", "Waver is running. Close it to update?", "Waver запущен. Закрыть его для обновления?"),
            "Waver", MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes));
        var worker = new Thread(() =>
        {
            try { Setup.Install(pack, desktop, p => progress = p, ask); }
            catch (OperationCanceledException) { cancelled = true; }
            catch (Exception e) { error = e; }
            BeginInvoke(new Action(() => Finished(error, cancelled)));
        });
        worker.IsBackground = true;
        worker.SetApartmentState(ApartmentState.STA); // raccourcis : objets COM du shell
        worker.Start();
    }

    void Finished(Exception error, bool cancelled)
    {
        if (error == null && !cancelled) { stage = Stage.Done; shownAt = clock.Elapsed.TotalSeconds; Invalidate(); return; }
        stage = Stage.Ready;
        Invalidate();
        if (error != null)
        {
            Setup.Log(error.ToString());
            MessageBox.Show(this, Lang.T("L’installation n’a pas abouti :", "Installation failed:", "Установка не удалась:") + "\n\n" + error.Message,
                "Waver", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    // ---- dessin ----
    // À gauche le texte, sur le fond graphite de Waver ; à droite la houle : un soleil qui se couche derrière des
    // vagues qui bougent. Pendant l'installation, l'eau monte avec la progression. Pas de halo, pas de dégradé
    // sur le texte : la couleur vient de la mer.
    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        double t = clock.Elapsed.TotalSeconds;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;

        DrawSea(g, new RectangleF(S(SEA), 0, ClientSize.Width - S(SEA), ClientSize.Height), t);

        // marque
        if (mark != null)
        {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.DrawImage(mark, R(26, 22, 22, 22));
        }
        TextRenderer.DrawText(g, "Waver", fBrand, new Point(S(54), S(22)), Text1, Color.Transparent);

        // fermer (sur la mer)
        var cb = CloseBox;
        if (hover == "close") using (var b = new SolidBrush(Color.FromArgb(36, 255, 255, 255))) Fill(g, b, cb, S(6));
        using (var pen = new Pen(stage == Stage.Busy ? Color.FromArgb(110, 255, 255, 255) : Text1, Math.Max(1f, 1.4f * k)))
        {
            float m = S(6), x = cb.X + cb.Width / 2f, y = cb.Y + cb.Height / 2f;
            g.DrawLine(pen, x - m, y - m, x + m, y + m);
            g.DrawLine(pen, x + m, y - m, x - m, y + m);
        }

        // petit titre (une barre inclinée à 13°, comme dans Waver), grand titre, texte
        string kicker = stage == Stage.Done ? Lang.T("C’EST INSTALLÉ", "ALL SET", "ГОТОВО")
            : update ? Lang.T("MISE À JOUR", "UPDATE", "ОБНОВЛЕНИЕ") : Lang.T("INSTALLATION", "SETUP", "УСТАНОВКА");
        using (var b = new SolidBrush(Accent))
        using (var p = Slanted(R(44, 94, 5, 13))) g.FillPath(b, p);
        TextRenderer.DrawText(g, Spaced(kicker), fKicker, new Point(S(58), S(92)), Text2, Color.Transparent);

        g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
        using (var b = new SolidBrush(Text1)) g.DrawString("Waver", fTitle, b, new PointF(S(36), S(110)), StringFormat.GenericTypographic);

        string sub;
        if (stage == Stage.Done)
            sub = desktop
                ? Lang.T("Waver est installé. Tu le retrouves dans le menu Démarrer et sur le Bureau.", "Waver is installed. You'll find it in the Start menu and on your desktop.", "Waver установлен. Он есть в меню «Пуск» и на рабочем столе.")
                : Lang.T("Waver est installé. Tu le retrouves dans le menu Démarrer.", "Waver is installed. You'll find it in the Start menu.", "Waver установлен. Он есть в меню «Пуск».");
        else if (update)
            sub = Lang.T("Waver est déjà là : il passe à la version {v}. Ta musique et tes réglages sont gardés.", "Waver is already installed: it will move to version {v}. Your music and settings are kept.", "Waver уже установлен: он обновится до версии {v}. Музыка и настройки сохранятся.").Replace("{v}", version);
        else
            sub = Lang.T("Le lecteur de musique pour ta propre bibliothèque. Version {v}.", "The music player for your own library. Version {v}.", "Музыкальный плеер для твоей библиотеки. Версия {v}.").Replace("{v}", version);
        TextRenderer.DrawText(g, sub, fSub, R(44, 184, 280, 48), Text2, Color.Transparent, TextFormatFlags.WordBreak | TextFormatFlags.NoPadding);

        if (stage == Stage.Ready)
        {
            // case à cocher
            var c = CheckArea;
            var box2 = new Rectangle(c.X, c.Y + S(2), S(18), S(18));
            using (var b = new SolidBrush(desktop ? Accent : Color.FromArgb(hover == "check" ? 40 : 24, 255, 255, 255))) Fill(g, b, box2, S(4));
            if (desktop)
                using (var pen = new Pen(Color.White, Math.Max(1.6f, 2f * k)) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
                    g.DrawLines(pen, new[] { new PointF(box2.X + S(4.5f), box2.Y + S(9.5f)), new PointF(box2.X + S(7.8f), box2.Y + S(12.8f)), new PointF(box2.X + S(13.5f), box2.Y + S(5.5f)) });
            TextRenderer.DrawText(g, Lang.T("Créer un raccourci sur le Bureau", "Create a desktop shortcut", "Создать ярлык на рабочем столе"),
                fSub, new Point(c.X + S(28), c.Y + S(1)), hover == "check" ? Text1 : Text2, Color.Transparent);

            DrawButton(g, Primary, update ? Lang.T("Mettre à jour", "Update", "Обновить") : Lang.T("Installer", "Install", "Установить"), true, hover == "primary");
            TextRenderer.DrawText(g, Lang.T("Dossier : ", "Folder: ", "Папка: ") + Where.Pretty(Where.Dir), fSmall,
                R(44, 346, 290, 18), Text3, Color.Transparent, TextFormatFlags.PathEllipsis | TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        }
        else if (stage == Stage.Busy)
        {
            int pct = (int)Math.Floor(Math.Min(1, progress) * 100);
            TextRenderer.DrawText(g, Lang.T("Installation… ", "Installing… ", "Установка… ") + pct + " %", fButton, new Point(S(44), S(266)), Text1, Color.Transparent);
            var track = R(44, 300, 280, 4);
            using (var b = new SolidBrush(Color.FromArgb(22, 255, 255, 255))) Fill(g, b, track, track.Height / 2);
            int w = Math.Max(track.Height, (int)(track.Width * Math.Min(1, progress)));
            using (var b = new SolidBrush(Accent)) Fill(g, b, new Rectangle(track.X, track.Y, w, track.Height), track.Height / 2);
            TextRenderer.DrawText(g, Lang.T("Quelques secondes, ensuite Waver démarre en un clin d’œil.", "Just a few seconds — after that, Waver starts in a blink.", "Несколько секунд — потом Waver будет запускаться мгновенно."),
                fSmall, R(44, 318, 290, 36), Text3, Color.Transparent, TextFormatFlags.WordBreak | TextFormatFlags.NoPadding);
        }
        else
        {
            DrawButton(g, Primary, Lang.T("Ouvrir Waver", "Open Waver", "Открыть Waver"), true, hover == "primary");
            DrawButton(g, Secondary, Lang.T("Fermer", "Close", "Закрыть"), false, hover == "secondary");
        }

        using (var line = new Pen(Color.FromArgb(28, 255, 255, 255))) g.DrawRectangle(line, 0, 0, ClientSize.Width - 1, ClientSize.Height - 1);
    }

    // la houle : ciel de nuit, soleil couchant, cinq vagues qui avancent chacune à son rythme
    void DrawSea(Graphics g, RectangleF r, double t)
    {
        var state = g.Save();
        g.SetClip(r);
        using (var sky = new LinearGradientBrush(new RectangleF(r.X, r.Y - 1, r.Width, r.Height + 2), Color.FromArgb(6, 18, 61), Color.FromArgb(22, 52, 150), 90f))
            g.FillRectangle(sky, r);
        double target = stage == Stage.Busy ? Math.Min(1, progress) : stage == Stage.Done ? 1 : 0;
        level += (target - level) * 0.06;

        // le soleil descend un peu quand l'eau monte
        float sr = r.Width * 0.3f, sx = r.X + r.Width * 0.56f, sy = r.Y + r.Height * (0.34f + 0.025f * (float)Math.Sin(t * 0.45)) + (float)(level * r.Height * 0.06);
        using (var p = new GraphicsPath())
        {
            p.AddEllipse(sx - sr, sy - sr, sr * 2, sr * 2);
            using (var b = new PathGradientBrush(p))
            {
                b.CenterPoint = new PointF(sx, sy - sr * 0.3f);
                b.CenterColor = Color.FromArgb(255, 243, 196);
                b.SurroundColors = new[] { Color.FromArgb(255, 128, 92) };
                g.FillPath(b, p);
            }
        }

        float rise = (float)(level * r.Height * 0.24);
        for (int i = 0; i < Waves.Length; i++)
        {
            float baseY = r.Y + r.Height * (0.58f + i * 0.09f) - rise * (1f - i * 0.1f);
            var pts = new PointF[16];
            for (int j = 0; j < pts.Length; j++)
            {
                float x = r.X - r.Width * 0.1f + j * (r.Width * 1.2f / (pts.Length - 1));
                double u = (x - r.X) / r.Width * Math.PI * 2;
                double y = Math.Sin(u * (0.8 + i * 0.22) + t * (0.55 + i * 0.12) + i * 1.7) * r.Height * (0.02 + 0.005 * i)
                    + Math.Sin(u * (2.0 + i * 0.3) - t * (0.8 + i * 0.1) + i) * r.Height * 0.007;
                pts[j] = new PointF(x, baseY + (float)y);
            }
            using (var path = new GraphicsPath())
            {
                path.AddCurve(pts, 0.5f);
                path.AddLine(pts[pts.Length - 1], new PointF(r.Right + 20, r.Bottom + 20));
                path.AddLine(new PointF(r.Right + 20, r.Bottom + 20), new PointF(r.X - 20, r.Bottom + 20));
                path.CloseFigure();
                using (var b = new SolidBrush(Waves[i])) g.FillPath(b, path);
            }
            using (var pen = new Pen(Color.FromArgb(150 - i * 25, 191, 224, 255), Math.Max(1f, 1.1f * k))) g.DrawCurve(pen, pts, 0.5f);
        }
        g.Restore(state);
    }

    // boutons : un parallélogramme incliné à 13°, comme ceux de Waver
    void DrawButton(Graphics g, Rectangle r, string text, bool primary, bool hot)
    {
        Color back = primary ? (hot ? AccentHi : Accent) : Color.FromArgb(hot ? 34 : 18, 255, 255, 255);
        using (var b = new SolidBrush(back))
        using (var p = Slanted(r)) g.FillPath(b, p);
        TextRenderer.DrawText(g, text, fButton, r, Color.White, Color.Transparent,
            TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
    }

    static GraphicsPath Slanted(Rectangle r)
    {
        float s = r.Height * 0.2309f; // tan 13°
        var p = new GraphicsPath();
        p.AddPolygon(new[] { new PointF(r.X + s, r.Y), new PointF(r.Right, r.Y), new PointF(r.Right - s, r.Bottom), new PointF(r.X, r.Bottom) });
        return p;
    }

    static string Spaced(string s)
    {
        var sb = new StringBuilder();
        foreach (char c in s) { if (sb.Length > 0) sb.Append(' '); sb.Append(c); }
        return sb.ToString();
    }

    static GraphicsPath Rounded(Rectangle r, int radius)
    {
        var p = new GraphicsPath();
        int d = Math.Max(1, Math.Min(radius * 2, Math.Min(r.Width, r.Height)));
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    static void Fill(Graphics g, Brush b, Rectangle r, int radius)
    {
        using (var p = Rounded(r, radius)) g.FillPath(b, p);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            timer.Dispose();
            foreach (var f in new[] { fBrand, fKicker, fTitle, fSub, fSmall, fButton }) f.Dispose();
            if (mark != null) mark.Dispose();
        }
        base.Dispose(disposing);
    }
}

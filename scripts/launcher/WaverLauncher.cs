// Waver en un seul fichier : release\Waver.exe.
//
// Ce petit programme (avec l'icône Waver) porte, collé à sa fin, tout Waver compressé : le moteur Electron
// (exe, DLL, pak, locales) et l'application. À la première ouverture d'une nouvelle version, il le
// décompresse une fois pour toutes dans %LOCALAPPDATA%\Waver\moteur\<version>, avec une petite fenêtre de
// progression ; ensuite il démarre directement ce moteur. Les anciennes versions sont supprimées dès
// qu'elles ne tournent plus. Les données de Waver (%APPDATA%\Waver) ne sont jamais touchées.
// Assemblé par scripts/build-exe.mjs avec le csc.exe du .NET Framework livré avec Windows (C# 5), avec
// WaverPack.cs (format du paquet, partagé avec l'installateur WaverSetup.cs).
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

static class WaverLauncher
{
    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int processId);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    const string READY = ".pret";

    [STAThread]
    static int Main(string[] args)
    {
        string self = Application.ExecutablePath;
        try
        {
            Pack pack = Pack.Open(self);
            string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Waver", "moteur");
            string dir = Path.Combine(root, pack.Id);
            // une seule décompression à la fois (double-clic répété, deux versions lancées ensemble)
            using (var gate = new Mutex(false, "Local\\WaverLauncher"))
            {
                try { gate.WaitOne(); } catch (AbandonedMutexException) { }
                try
                {
                    if (!Ready(dir)) Extract(pack, dir);
                    Start(Path.Combine(dir, "Waver.exe"), self, args);
                    Cleanup(root, pack.Id);
                }
                finally { gate.ReleaseMutex(); }
            }
            return 0;
        }
        catch (Exception e)
        {
            MessageBox.Show("Impossible de démarrer Waver.\n\n" + e.Message, "Waver", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    static bool Ready(string dir)
    {
        return File.Exists(Path.Combine(dir, READY)) && File.Exists(Path.Combine(dir, "Waver.exe"));
    }

    // Décompression dans <id>.tmp puis renommage : un dossier <id> est toujours complet
    static void Extract(Pack pack, string dir)
    {
        string tmp = dir + ".tmp";
        Exception error = null;
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        var splash = new Splash(Icon.ExtractAssociatedIcon(pack.Source));
        var worker = new Thread(() =>
        {
            try
            {
                if (Directory.Exists(tmp)) Directory.Delete(tmp, true);
                if (Directory.Exists(dir)) Directory.Delete(dir, true); // reste incomplet d'une version précédente
                pack.ExtractTo(tmp, splash.Progress);
                File.WriteAllText(Path.Combine(tmp, READY), pack.Id);
                // l'antivirus peut tenir un fichier tout juste écrit quelques instants
                for (int i = 0; ; i++)
                {
                    try { Directory.Move(tmp, dir); break; }
                    catch (IOException) { if (i >= 20) throw; Thread.Sleep(250); }
                    catch (UnauthorizedAccessException) { if (i >= 20) throw; Thread.Sleep(250); }
                }
            }
            catch (Exception e) { error = e; }
            splash.Finish();
        });
        worker.IsBackground = true;
        splash.Shown += (s, e) => worker.Start();
        Application.Run(splash);
        worker.Join();
        if (error != null) throw new Exception("La décompression a échoué : " + error.Message, error);
    }

    static void Start(string exe, string self, string[] args)
    {
        var line = new StringBuilder();
        foreach (string a in args) { if (line.Length > 0) line.Append(' '); line.Append(Quote(a)); }
        var psi = new ProcessStartInfo(exe, line.ToString());
        psi.UseShellExecute = false;
        psi.WorkingDirectory = Path.GetDirectoryName(exe);
        // Waver sait ainsi quel exe épingler à la barre des tâches : celui-ci, pas le moteur
        psi.EnvironmentVariables["WAVER_LAUNCHER"] = self;
        // la fenêtre de Waver (ou celle déjà ouverte) peut passer au premier plan
        AllowSetForegroundWindow(-1);
        Process.Start(psi);
    }

    // Anciennes versions : un dossier qu'on ne peut pas renommer est encore utilisé (Waver ouvert) → gardé.
    // Renommer d'abord évite de supprimer à moitié une version qui tourne.
    static void Cleanup(string root, string keep)
    {
        string[] dirs;
        try { dirs = Directory.GetDirectories(root); } catch { return; }
        foreach (string d in dirs)
        {
            string name = Path.GetFileName(d);
            if (string.Equals(name, keep, StringComparison.OrdinalIgnoreCase)) continue;
            string gone = d.EndsWith(".suppr", StringComparison.OrdinalIgnoreCase) ? d : d + ".suppr";
            try
            {
                if (gone != d) Directory.Move(d, gone);
                Directory.Delete(gone, true);
            }
            catch { }
        }
    }

    // Guillemets à la manière de CommandLineToArgvW : chaque argument revient intact dans process.argv
    static string Quote(string a)
    {
        if (a.Length > 0 && a.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) return a;
        var s = new StringBuilder("\"");
        int slashes = 0;
        foreach (char c in a)
        {
            if (c == '\\') { slashes++; continue; }
            if (c == '"') { s.Append('\\', slashes * 2 + 1); s.Append('"'); slashes = 0; continue; }
            s.Append('\\', slashes); slashes = 0; s.Append(c);
        }
        s.Append('\\', slashes * 2);
        s.Append('"');
        return s.ToString();
    }
}

// Petite fenêtre « Préparation de Waver » (seulement à la première ouverture d'une nouvelle version)
sealed class Splash : Form
{
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

    double value;
    int shown = -1;
    readonly float scale;

    public Splash(Icon icon)
    {
        using (var g = Graphics.FromHwnd(IntPtr.Zero)) scale = g.DpiX / 96f;
        Text = "Waver";
        Icon = icon;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(S(380), S(118));
        BackColor = Color.FromArgb(12, 13, 15);
        DoubleBuffered = true;
    }

    int S(float v) { return (int)Math.Round(v * scale); }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        try { int round = 2; DwmSetWindowAttribute(Handle, 33, ref round, 4); } catch { } // coins arrondis (Windows 11)
    }

    public void Progress(double p)
    {
        int pct = (int)(p * 100);
        if (pct == shown || !IsHandleCreated) return;
        shown = pct;
        value = p;
        try { BeginInvoke(new Action(Invalidate)); } catch { }
    }

    public void Finish()
    {
        try { BeginInvoke(new Action(Close)); } catch { }
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        using (var title = new Font("Segoe UI Semibold", 13f))
        using (var sub = new Font("Segoe UI", 9.5f))
        {
            TextRenderer.DrawText(g, "Waver", title, new Point(S(24), S(20)), Color.FromArgb(242, 242, 243), BackColor);
            TextRenderer.DrawText(g, "Préparation de la nouvelle version…  " + (int)(value * 100) + " %", sub,
                new Point(S(24), S(52)), Color.FromArgb(164, 165, 170), BackColor);
        }
        var track = new Rectangle(S(24), S(88), ClientSize.Width - S(48), Math.Max(2, S(4)));
        using (var b = new SolidBrush(Color.FromArgb(38, 39, 44))) g.FillRectangle(b, track);
        using (var b = new SolidBrush(Color.FromArgb(47, 107, 255)))
            g.FillRectangle(b, new Rectangle(track.X, track.Y, (int)(track.Width * Math.Min(1, value)), track.Height));
        using (var line = new Pen(Color.FromArgb(40, 255, 255, 255))) g.DrawRectangle(line, 0, 0, ClientSize.Width - 1, ClientSize.Height - 1);
    }
}

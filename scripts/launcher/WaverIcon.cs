// Pose l'icône de Waver (fichier .ico) sur un exe Windows : ici le moteur Electron de Waver, pour que le
// Gestionnaire des tâches, l'Explorateur et la barre des tâches montrent le logo Waver et non l'icône d'origine.
// Remplace toutes les icônes de l'exe (RT_GROUP_ICON + RT_ICON) avec l'API Windows UpdateResource.
//
//   WaverIcon.exe <exe> <icone.ico>     pose l'icône
//   WaverIcon.exe <exe> --liste         montre les groupes d'icônes présents
//
// Compilé par scripts/build-exe.mjs avec le csc.exe du .NET Framework livré avec Windows (C# 5).
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;

static class WaverIcon
{
    const uint LOAD_AS_DATAFILE = 0x2 | 0x20; // LOAD_LIBRARY_AS_DATAFILE | LOAD_LIBRARY_AS_IMAGE_RESOURCE
    static readonly IntPtr RT_ICON = (IntPtr)3;
    static readonly IntPtr RT_GROUP_ICON = (IntPtr)14;

    delegate bool EnumNameProc(IntPtr module, IntPtr type, IntPtr name, IntPtr param);
    delegate bool EnumLangProc(IntPtr module, IntPtr type, IntPtr name, ushort lang, IntPtr param);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr LoadLibraryEx(string file, IntPtr reserved, uint flags);
    [DllImport("kernel32.dll")] static extern bool FreeLibrary(IntPtr module);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool EnumResourceNames(IntPtr module, IntPtr type, EnumNameProc cb, IntPtr param);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool EnumResourceLanguages(IntPtr module, IntPtr type, IntPtr name, EnumLangProc cb, IntPtr param);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr BeginUpdateResource(string file, bool deleteExisting);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode, EntryPoint = "UpdateResourceW")]
    static extern bool UpdateById(IntPtr update, IntPtr type, IntPtr name, ushort lang, byte[] data, uint size);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode, EntryPoint = "UpdateResourceW")]
    static extern bool UpdateByName(IntPtr update, IntPtr type, string name, ushort lang, byte[] data, uint size);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool EndUpdateResource(IntPtr update, bool discard);

    // Un nom de ressource : un numéro, ou une chaîne
    sealed class Res
    {
        public int Id = -1; public string Name; public List<ushort> Langs = new List<ushort>();
        public override string ToString() { return (Name ?? ("#" + Id)) + " (langues " + string.Join(", ", Langs) + ")"; }
    }

    static List<Res> List(IntPtr module, IntPtr type)
    {
        var all = new List<Res>();
        EnumResourceNames(module, type, (m, t, name, p) =>
        {
            var r = new Res();
            long v = name.ToInt64();
            if ((v >> 16) == 0) r.Id = (int)v; else r.Name = Marshal.PtrToStringUni(name);
            EnumResourceLanguages(m, t, name, (m2, t2, n2, lang, p2) => { r.Langs.Add(lang); return true; }, IntPtr.Zero);
            all.Add(r);
            return true;
        }, IntPtr.Zero);
        return all;
    }

    static void Set(IntPtr update, IntPtr type, Res r, ushort lang, byte[] data)
    {
        bool ok = r.Name != null
            ? UpdateByName(update, type, r.Name, lang, data, data == null ? 0u : (uint)data.Length)
            : UpdateById(update, type, (IntPtr)r.Id, lang, data, data == null ? 0u : (uint)data.Length);
        if (!ok) throw new IOException("UpdateResource a échoué (" + Marshal.GetLastWin32Error() + ") pour " + r);
    }

    static int Main(string[] args)
    {
        Console.OutputEncoding = new System.Text.UTF8Encoding(false); // accents lisibles dans le journal du build
        try
        {
            if (args.Length < 2) { Console.Error.WriteLine("usage : WaverIcon.exe <exe> <icone.ico> | --liste"); return 2; }
            string exe = Path.GetFullPath(args[0]);

            IntPtr module = LoadLibraryEx(exe, IntPtr.Zero, LOAD_AS_DATAFILE);
            if (module == IntPtr.Zero) throw new IOException("impossible d'ouvrir " + exe + " (" + Marshal.GetLastWin32Error() + ")");
            List<Res> groups, icons;
            try { groups = List(module, RT_GROUP_ICON); icons = List(module, RT_ICON); }
            finally { FreeLibrary(module); }

            if (args[1] == "--liste")
            {
                Console.WriteLine("groupes d'icônes : " + groups.Count);
                foreach (var g in groups) Console.WriteLine("  " + g);
                Console.WriteLine("icônes : " + icons.Count);
                return 0;
            }

            // .ico : ICONDIR (6 octets) puis une entrée de 16 octets par image
            byte[] ico = File.ReadAllBytes(args[1]);
            int count = BitConverter.ToUInt16(ico, 4);
            if (BitConverter.ToUInt16(ico, 2) != 1 || count == 0) throw new InvalidDataException("ce n'est pas un fichier .ico");

            // l'icône de l'exe est son premier groupe : on garde son nom et sa langue
            Res main = groups.Count > 0 ? groups[0] : new Res { Id = 1 };
            ushort lang = main.Langs.Count > 0 ? main.Langs[0] : (ushort)1033;

            IntPtr update = BeginUpdateResource(exe, false);
            if (update == IntPtr.Zero) throw new IOException("BeginUpdateResource a échoué (" + Marshal.GetLastWin32Error() + ")");
            bool done = false;
            try
            {
                foreach (var g in groups) foreach (ushort l in g.Langs) Set(update, RT_GROUP_ICON, g, l, null);
                foreach (var i in icons) foreach (ushort l in i.Langs) Set(update, RT_ICON, i, l, null);

                var dir = new MemoryStream();
                var w = new BinaryWriter(dir);
                w.Write((ushort)0); w.Write((ushort)1); w.Write((ushort)count);
                for (int k = 0; k < count; k++)
                {
                    int e = 6 + k * 16;
                    byte width = ico[e], height = ico[e + 1], colors = ico[e + 2];
                    ushort planes = BitConverter.ToUInt16(ico, e + 4), bits = BitConverter.ToUInt16(ico, e + 6);
                    int size = BitConverter.ToInt32(ico, e + 8), offset = BitConverter.ToInt32(ico, e + 12);
                    if (offset < 0 || size <= 0 || offset + size > ico.Length) throw new InvalidDataException("image " + k + " hors du fichier .ico");
                    var data = new byte[size];
                    Buffer.BlockCopy(ico, offset, data, 0, size);
                    var icon = new Res { Id = k + 1 };
                    Set(update, RT_ICON, icon, lang, data);
                    // entrée du groupe : comme celle du .ico, avec le numéro de l'icône au lieu de sa position
                    w.Write(width); w.Write(height); w.Write(colors); w.Write((byte)0);
                    w.Write(planes == 0 ? (ushort)1 : planes); w.Write(bits == 0 ? (ushort)32 : bits);
                    w.Write(size); w.Write((ushort)(k + 1));
                }
                w.Flush();
                Set(update, RT_GROUP_ICON, main, lang, dir.ToArray());
                done = true;
            }
            finally
            {
                if (!EndUpdateResource(update, !done) && done) throw new IOException("EndUpdateResource a échoué (" + Marshal.GetLastWin32Error() + ")");
            }
            Console.WriteLine("icône posée : " + count + " images, groupe " + main + " (" + groups.Count + " groupe(s) et " + icons.Count + " icône(s) remplacés)");
            return 0;
        }
        catch (Exception e)
        {
            Console.Error.WriteLine("WaverIcon : " + e.Message);
            return 1;
        }
    }
}

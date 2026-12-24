// Format du paquet collé à la fin de release\Waver.exe et de release\Waver-Setup.exe (partagé par WaverLauncher.cs
// et WaverSetup.cs ; écrit par scripts/build-exe.mjs).
//
// Fin du fichier : [entrées][id][int32 longueur id][int32 nombre][int64 taille totale][int64 longueur entrées]["WAVERPK1"]
// Entrée : [uint16 longueur chemin][chemin UTF-8 avec « / »][octet : 0 brut, 1 deflate][int64 taille][int64 taille stockée][données]
// Tout ce qui précède les entrées est le programme lui-même (« Start » octets).
using System;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Text.RegularExpressions;

// Contenu collé à la fin de l'exe
sealed class Pack
{
    public string Source, Id;
    public long Start, Total;
    public int Count;

    static Exception Broken() { return new InvalidDataException("ce fichier est incomplet ou abîmé : télécharge-le ou copie-le à nouveau."); }

    // null si le fichier ne porte pas de paquet (par ex. le désinstalleur, qui n'est que le programme)
    public static Pack TryOpen(string file)
    {
        try { return Open(file); } catch { return null; }
    }

    // Le programme seul, sans le paquet : l'installateur s'en sert comme désinstalleur
    public void CopyProgramTo(string target)
    {
        using (var f = new FileStream(Source, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        using (var o = new FileStream(target, FileMode.Create, FileAccess.Write, FileShare.None))
        {
            var buf = new byte[1 << 16];
            long left = Start;
            while (left > 0)
            {
                int k = f.Read(buf, 0, (int)Math.Min(buf.Length, left));
                if (k <= 0) throw Broken();
                o.Write(buf, 0, k);
                left -= k;
            }
        }
    }

    public static Pack Open(string file)
    {
        using (var f = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        {
            if (f.Length < 32) throw Broken();
            var r = new BinaryReader(f);
            f.Position = f.Length - 32;
            int idLen = r.ReadInt32();
            int count = r.ReadInt32();
            long total = r.ReadInt64();
            long entries = r.ReadInt64();
            string magic = Encoding.ASCII.GetString(r.ReadBytes(8));
            if (magic != "WAVERPK1" || idLen <= 0 || idLen > 200 || count <= 0 || entries <= 0) throw Broken();
            long start = f.Length - 32 - idLen - entries;
            if (start < 0) throw Broken();
            f.Position = f.Length - 32 - idLen;
            string id = Encoding.UTF8.GetString(r.ReadBytes(idLen));
            if (!Regex.IsMatch(id, "^[A-Za-z0-9._-]+$")) throw Broken();
            var p = new Pack();
            p.Source = file; p.Id = id; p.Start = start; p.Total = total; p.Count = count;
            return p;
        }
    }

    public void ExtractTo(string dir, Action<double> progress)
    {
        Directory.CreateDirectory(dir);
        string inside = Path.GetFullPath(dir).TrimEnd('\\') + "\\";
        var buf = new byte[1 << 16];
        long done = 0;
        using (var f = new FileStream(Source, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 16))
        {
            var r = new BinaryReader(f);
            f.Position = Start;
            for (int i = 0; i < Count; i++)
            {
                int n = r.ReadUInt16();
                string rel = Encoding.UTF8.GetString(r.ReadBytes(n));
                byte method = r.ReadByte();
                long size = r.ReadInt64();
                long stored = r.ReadInt64();
                long next = f.Position + stored;
                string target = Path.GetFullPath(Path.Combine(dir, rel.Replace('/', '\\')));
                if (!target.StartsWith(inside, StringComparison.OrdinalIgnoreCase) || size < 0 || stored < 0) throw Broken();
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                using (var o = new FileStream(target, FileMode.Create, FileAccess.Write, FileShare.None, 1 << 16))
                {
                    Stream src = new Slice(f, stored);
                    if (method == 1) src = new DeflateStream(src, CompressionMode.Decompress);
                    else if (method != 0) throw Broken();
                    using (src)
                    {
                        int k;
                        while ((k = src.Read(buf, 0, buf.Length)) > 0) { o.Write(buf, 0, k); done += k; progress(Total > 0 ? (double)done / Total : 0); }
                    }
                    if (o.Length != size) throw Broken();
                }
                f.Position = next;
            }
        }
    }
}

// Lecture bornée d'une partie du fichier (ne ferme pas le fichier)
sealed class Slice : Stream
{
    readonly Stream inner;
    long left;
    public Slice(Stream inner, long length) { this.inner = inner; left = length; }
    public override int Read(byte[] buffer, int offset, int count)
    {
        if (left <= 0) return 0;
        if (count > left) count = (int)left;
        int k = inner.Read(buffer, offset, count);
        left -= k;
        return k;
    }
    public override bool CanRead { get { return true; } }
    public override bool CanSeek { get { return false; } }
    public override bool CanWrite { get { return false; } }
    public override long Length { get { throw new NotSupportedException(); } }
    public override long Position { get { throw new NotSupportedException(); } set { throw new NotSupportedException(); } }
    public override void Flush() { }
    public override long Seek(long offset, SeekOrigin origin) { throw new NotSupportedException(); }
    public override void SetLength(long value) { throw new NotSupportedException(); }
    public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
}

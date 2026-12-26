// Faz de instalador no ensaio: só anota como foi chamado. Não instala, não apaga, não fecha nada.
using System;
using System.IO;

class InstaladorFalso
{
    static int Main(string[] args)
    {
        var registo = Environment.GetEnvironmentVariable("JOCA_ENSAIO_REGISTO");
        if (!string.IsNullOrEmpty(registo))
        {
            File.AppendAllText(
                registo,
                DateTime.UtcNow.ToString("o") + " " + string.Join(" ", args) + Environment.NewLine);
        }
        return 0;
    }
}

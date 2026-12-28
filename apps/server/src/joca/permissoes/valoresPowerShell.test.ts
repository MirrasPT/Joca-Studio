import { assert, it } from "vite-plus/test";

import { soLeValores } from "./valoresPowerShell.ts";

it.each([
  "if ((gi a.txt).Delete()) { 1 }",
  "if ((gps node).Kill()) { 1 }",
  "(gi a.txt).MoveTo('b.txt')",
  "(gi a.txt).CopyTo('b.txt')",
  '"$((gi a.txt).Delete())"',
  "Write-Output $((gps node).Kill())",
  "gci | select @{n='a';e={$_.Delete()}}",
  "gci | ? { $_.Delete() }",
  "[IO.File]::WriteAllText('a.txt', 'x')",
  "[IO.File] :: Delete('a.txt')",
  "(gi a.txt).'Delete'()",
  "$m = 'Delete'; (gi a.txt).$m()",
  "gci | % Delete",
  "gci | ForEach-Object -MemberName Delete",
  "(gci).ForEach('Delete')",
  "gci | % { $_.Name = 'a' }",
  "(gi a.txt).LastWriteTime = Get-Date",
  "gci | % { $_.Attributes = 'Hidden' }",
  "$x.Attributes += 'Hidden'",
  "$x.Length++",
])("PowerShell that may change something is no reading: %s", (comando) => {
  assert.isFalse(soLeValores(comando));
});

it.each([
  "Get-Process node | Select-Object Id, StartTime",
  "gci | ? { $_.Name.StartsWith('a') -and $_.Name.Contains('b') }",
  "gci | % { $_.CreationTime.ToString('HH:mm') }",
  "(gc a.txt).Trim().Split(',')[0].ToUpper()",
  "$a = gci; $a.Count",
  "gci | % Name",
  "gci | select @{n='a';e={$_.Name.ToLower()}}",
  "'a.Delete()'",
  "if ((gi a.txt).Length -gt 5) { 1 }",
])("PowerShell that only looks is: %s", (comando) => {
  assert.isTrue(soLeValores(comando));
});

{$mode delphi}
program bugs;
uses SysUtils;
type A = array of Int64;
function Average(a, b: Int64): Int64; begin Result := (a + b) div 2 end;
function Last(const xs: A): Int64; begin Result := xs[Length(xs)] end;
function Mean(total, count: Int64): Int64; begin Result := total div count end;
function Walk(n, step: Int64): Int64; var i: Int64; begin i := 0; Result := 0; while i < n do begin i := i + step; Inc(Result) end end;
var b: string; zero, big: Int64; xs: A;
begin b := ParamStr(1); zero := ParamCount - 1; big := 9000000000000000000 + zero; SetLength(xs, 3);
  if b = 'overflow' then WriteLn(Average(big, big)) else if b = 'bounds' then WriteLn(Last(xs)) else if b = 'divzero' then WriteLn(Mean(10, zero)) else WriteLn(Walk(10, zero)) end.

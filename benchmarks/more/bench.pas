{ The seven programs of ../programs in Object Pascal (Delphi's language): ./bench NAME }
{$mode delphi}{$pointermath on}{$minfpconstprec 64}
program bench;
uses SysUtils, Math, Generics.Collections, Generics.Defaults;
type R5 = array[0..4] of Double; A = array of Int64;
const Vocab: array[0..24] of string = ('time', 'person', 'year', 'way', 'day', 'thing', 'man', 'world', 'life', 'hand', 'part', 'child', 'eye', 'woman', 'place', 'work', 'week', 'case', 'point', 'government', 'company', 'number', 'group', 'problem', 'fact');
var m: R5 = (1.0, 0.000954791938424326609, 0.000285885980666130812, 0.0000436624404335156298, 0.0000515138902046611451); x: R5 = (0.0, 4.84143144246472090, 8.34336671824457987, 12.8943695621391310, 15.3796971148509165); y: R5 = (0.0, -1.16032004402742839, 4.12479856412430479, -15.1111514016986312, -25.9193146099879641); z: R5 = (0.0, -0.103622044471123109, -0.403523417114321381, -0.223307578892655734, 0.179258772950371181); vx: R5 = (0.0, 0.00166007664274403694, -0.00276742510726862411, 0.00296460137564761618, 0.00268067772490389322); vy: R5 = (0.0, 0.00769901118419740425, 0.00499852801234917238, 0.00237847173959480950, 0.00162824170038242295); vz: R5 = (0.0, -0.0000690460016972063023, 0.0000230417297573763929, -0.0000296589568540237556, -0.0000951592254519715870);
function Fib(n: Int64): Int64; begin if n < 2 then Result := n else Result := Fib(n - 1) + Fib(n - 2) end;
function Sieve: Int64; var n, i, j: Int64; f: array of Boolean;
begin n := 20000000; SetLength(f, n + 1); FillChar(f[0], n + 1, 1); Result := 0; i := 2;
  while i <= n do begin if f[i] then begin Inc(Result); j := i * i; while j <= n do begin f[j] := False; j := j + i end end; Inc(i) end end;
function Mandelbrot: Int64; var px, py, k: Integer; cx, cy, a, b, t: Double;
begin Result := 0; for py := 0 to 999 do for px := 0 to 999 do begin cx := px * 3.0 / 1000 - 2; cy := py * 2.0 / 1000 - 1; a := 0; b := 0; k := 0;
  while (k < 200) and (a * a + b * b <= 4) do begin t := a * a - b * b + cx; b := 2 * a * b + cy; a := t; Inc(k) end; if k = 200 then Inc(Result) end end;
function Energy: Double; var i, j: Integer;
begin Result := 0; for i := 0 to 4 do begin Result := Result + 0.5 * m[i] * (vx[i] * vx[i] + vy[i] * vy[i] + vz[i] * vz[i]);
  for j := i + 1 to 4 do Result := Result - m[i] * m[j] / Sqrt(Sqr(x[i] - x[j]) + Sqr(y[i] - y[j]) + Sqr(z[i] - z[j])) end end;
procedure Nbody; var SM, px, py, pz, e0, dt, a, b, c, d, g: Double; i, j, s: Integer;
begin SM := 4 * 3.141592653589793 * 3.141592653589793; px := 0; py := 0; pz := 0; dt := 0.01;
  for i := 0 to 4 do begin m[i] := m[i] * SM; vx[i] := vx[i] * 365.24; vy[i] := vy[i] * 365.24; vz[i] := vz[i] * 365.24; px := px + vx[i] * m[i]; py := py + vy[i] * m[i]; pz := pz + vz[i] * m[i] end;
  vx[0] := -px / SM; vy[0] := -py / SM; vz[0] := -pz / SM; e0 := Energy;
  for s := 1 to 2000000 do begin
    for i := 0 to 4 do for j := i + 1 to 4 do begin a := x[i] - x[j]; b := y[i] - y[j]; c := z[i] - z[j]; d := a * a + b * b + c * c; g := dt / (d * Sqrt(d));
      vx[i] := vx[i] - a * m[j] * g; vy[i] := vy[i] - b * m[j] * g; vz[i] := vz[i] - c * m[j] * g; vx[j] := vx[j] + a * m[i] * g; vy[j] := vy[j] + b * m[i] * g; vz[j] := vz[j] + c * m[i] * g end;
    for i := 0 to 4 do begin x[i] := x[i] + dt * vx[i]; y[i] := y[i] + dt * vy[i]; z[i] := z[i] + dt * vz[i] end end;
  WriteLn('[', Floor64(e0 * 1e9 + 0.5), ', ', Floor64(Energy * 1e9 + 0.5), ']') end;
function Numbers: A; var i: Integer; s: Int64; begin SetLength(Result, 3000000); s := 42; for i := 0 to High(Result) do begin s := s * 16807 mod 2147483647; Result[i] := s end end;
function Check(const v: A): Int64; var i: Integer; begin Result := 0; i := 0; while i < Length(v) do begin Result := (Result + v[i]) mod 1000000007; i := i + 1000 end; for i := 1 to High(v) do if v[i - 1] > v[i] then Halt(1) end;
procedure Qs(const v: A; l, h: Int64); var p, t, i, j: Int64;
begin while l < h do begin p := v[(l + h) div 2]; i := l; j := h; while i <= j do begin while v[i] < p do Inc(i); while v[j] > p do Dec(j); if i <= j then begin t := v[i]; v[i] := v[j]; v[j] := t; Inc(i); Dec(j) end end;
  if j - l < h - i then begin Qs(v, l, j); l := i end else begin Qs(v, i, h); h := j end end end;
function Words: Int64; var c: TDictionary<string, Int64>; s, b, o: Int64; i: Integer; w: string;
begin c := TDictionary<string, Int64>.Create; s := 7; b := 0; for i := 1 to 2000000 do begin s := s * 16807 mod 2147483647; w := Vocab[s mod 25] + IntToStr(s mod 97); if not c.TryGetValue(w, o) then o := 0; c.AddOrSetValue(w, o + 1) end;
  for o in c.Values do if o > b then b := o; Result := Int64(c.Count) * 100000 + b end;
var p: string; v: A;
begin p := ParamStr(1);
  if p = 'fib' then WriteLn(Fib(32)) else if p = 'sieve' then WriteLn(Sieve) else if p = 'mandelbrot' then WriteLn(Mandelbrot) else if p = 'nbody' then Nbody else if p = 'words' then WriteLn(Words)
  else if p = 'quicksort' then begin v := Numbers; Qs(v, 0, High(v)); WriteLn(Check(v)) end else begin v := Numbers; TArrayHelper<Int64>.Sort(v); WriteLn(Check(v)) end end.

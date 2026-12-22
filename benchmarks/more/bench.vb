' The seven programs of ../programs in Visual Basic: bench NAME
Imports System
Imports System.Collections.Generic
Module Bench
  Function Fib(n As Long) As Long
    If n < 2 Then Return n
    Return Fib(n - 1) + Fib(n - 2)
  End Function
  Function Sieve() As Long
    Dim n As Long = 20000000, c As Long = 0
    Dim f(20000000) As Boolean
    For i As Long = 0 To n : f(i) = True : Next
    For i As Long = 2 To n
      If f(i) Then
        c += 1
        For j As Long = i * i To n Step i : f(j) = False : Next
      End If
    Next
    Return c
  End Function
  Function Mandelbrot() As Long
    Dim n As Long = 0
    For py = 0 To 999 : For px = 0 To 999
      Dim cx = px * 3.0 / 1000 - 2, cy = py * 2.0 / 1000 - 1, x = 0.0, y = 0.0, k = 0
      While k < 200 AndAlso x * x + y * y <= 4
        Dim t = x * x - y * y + cx
        y = 2 * x * y + cy : x = t : k += 1
      End While
      If k = 200 Then n += 1
    Next : Next
    Return n
  End Function
  Dim m() As Double = {1.0, 0.000954791938424326609, 0.000285885980666130812, 0.0000436624404335156298, 0.0000515138902046611451}
  Dim x() As Double = {0.0, 4.84143144246472090, 8.34336671824457987, 12.8943695621391310, 15.3796971148509165}
  Dim y() As Double = {0.0, -1.16032004402742839, 4.12479856412430479, -15.1111514016986312, -25.9193146099879641}
  Dim z() As Double = {0.0, -0.103622044471123109, -0.403523417114321381, -0.223307578892655734, 0.179258772950371181}
  Dim vx() As Double = {0.0, 0.00166007664274403694, -0.00276742510726862411, 0.00296460137564761618, 0.00268067772490389322}
  Dim vy() As Double = {0.0, 0.00769901118419740425, 0.00499852801234917238, 0.00237847173959480950, 0.00162824170038242295}
  Dim vz() As Double = {0.0, -0.0000690460016972063023, 0.0000230417297573763929, -0.0000296589568540237556, -0.0000951592254519715870}
  Function Energy() As Double
    Dim e = 0.0
    For i = 0 To 4
      e += 0.5 * m(i) * (vx(i) * vx(i) + vy(i) * vy(i) + vz(i) * vz(i))
      For j = i + 1 To 4
        Dim a = x(i) - x(j), b = y(i) - y(j), c = z(i) - z(j)
        e -= m(i) * m(j) / Math.Sqrt(a * a + b * b + c * c)
      Next
    Next
    Return e
  End Function
  Sub Advance(steps As Integer, dt As Double, m() As Double, x() As Double, y() As Double, z() As Double, vx() As Double, vy() As Double, vz() As Double)
    For s = 1 To steps
      For i = 0 To 4
        For j = i + 1 To 4
          Dim a = x(i) - x(j), b = y(i) - y(j), c = z(i) - z(j)
          Dim d = a * a + b * b + c * c
          Dim g = dt / (d * Math.Sqrt(d))
          vx(i) -= a * m(j) * g : vy(i) -= b * m(j) * g : vz(i) -= c * m(j) * g
          vx(j) += a * m(i) * g : vy(j) += b * m(i) * g : vz(j) += c * m(i) * g
        Next
      Next
      For i = 0 To 4 : x(i) += dt * vx(i) : y(i) += dt * vy(i) : z(i) += dt * vz(i) : Next
    Next
  End Sub
  Function Nbody() As String
    Dim SM = 4 * 3.141592653589793 * 3.141592653589793, px = 0.0, py = 0.0, pz = 0.0
    For i = 0 To 4
      m(i) *= SM : vx(i) *= 365.24 : vy(i) *= 365.24 : vz(i) *= 365.24
      px += vx(i) * m(i) : py += vy(i) * m(i) : pz += vz(i) * m(i)
    Next
    vx(0) = -px / SM : vy(0) = -py / SM : vz(0) = -pz / SM
    Dim e0 = Energy()
    Advance(2000000, 0.01, m, x, y, z, vx, vy, vz)
    Return "[" & CLng(Math.Floor(e0 * 1e9 + 0.5)) & ", " & CLng(Math.Floor(Energy() * 1e9 + 0.5)) & "]"
  End Function
  Function Numbers() As Long()
    Dim a(2999999) As Long, s As Long = 42
    For i = 0 To a.Length - 1 : s = s * 16807 Mod 2147483647 : a(i) = s : Next
    Return a
  End Function
  Function Check(a() As Long) As Long
    Dim c As Long = 0
    For i = 0 To a.Length - 1 Step 1000 : c = (c + a(i)) Mod 1000000007 : Next
    For i = 1 To a.Length - 1
      If a(i - 1) > a(i) Then Throw New Exception()
    Next
    Return c
  End Function
  Sub Qs(a() As Long, l As Long, h As Long)
    While l < h
      Dim p = a((l + h) \ 2), i = l, j = h
      While i <= j
        While a(i) < p : i += 1 : End While
        While a(j) > p : j -= 1 : End While
        If i <= j Then
          Dim t = a(i)
          a(i) = a(j) : a(j) = t : i += 1 : j -= 1
        End If
      End While
      If j - l < h - i Then
        Qs(a, l, j) : l = i
      Else
        Qs(a, i, h) : h = j
      End If
    End While
  End Sub
  Function Words() As Long
    Dim v() As String = {"time", "person", "year", "way", "day", "thing", "man", "world", "life", "hand", "part", "child", "eye", "woman", "place", "work", "week", "case", "point", "government", "company", "number", "group", "problem", "fact"}
    Dim c As New Dictionary(Of String, Long), s As Long = 7, b As Long = 0
    For i = 1 To 2000000
      s = s * 16807 Mod 2147483647
      Dim w = v(s Mod v.Length) & (s Mod 97), o As Long = 0
      c.TryGetValue(w, o)
      c(w) = o + 1
    Next
    For Each o In c.Values : b = Math.Max(b, o) : Next
    Return c.Count * 100000 + b
  End Function
  Sub Main(v() As String)
    Dim a() As Long
    Select Case v(0)
      Case "fib" : Console.WriteLine(Fib(32))
      Case "sieve" : Console.WriteLine(Sieve())
      Case "mandelbrot" : Console.WriteLine(Mandelbrot())
      Case "nbody" : Console.WriteLine(Nbody())
      Case "quicksort" : a = Numbers() : Qs(a, 0, a.Length - 1) : Console.WriteLine(Check(a))
      Case "sort" : a = Numbers() : Array.Sort(a) : Console.WriteLine(Check(a))
      Case "words" : Console.WriteLine(Words())
    End Select
  End Sub
End Module

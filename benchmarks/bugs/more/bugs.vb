Imports System
Imports System.Collections.Generic
Module Bugs
  Function Average(a As Long, b As Long) As Long
    Return (a + b) \ 2
  End Function
  Function Last(xs As List(Of Long)) As Long
    Return xs(xs.Count)
  End Function
  Function Mean(total As Long, count As Long) As Long
    Return total \ count
  End Function
  Function Walk(n As Long, stp As Long) As Long
    Dim i As Long = 0, steps As Long = 0
    While i < n
      i += stp : steps = steps Xor 1
    End While
    Return steps
  End Function
  Sub Main(v() As String)
    Dim zero As Long = v.Length - 1, big As Long = 9000000000000000000 + zero
    Select Case v(0)
      Case "overflow" : Console.WriteLine(Average(big, big))
      Case "bounds" : Console.WriteLine(Last(New List(Of Long) From {1, 2, 3}))
      Case "divzero" : Console.WriteLine(Mean(10, zero))
      Case Else : Console.WriteLine(Walk(10, zero))
    End Select
  End Sub
End Module

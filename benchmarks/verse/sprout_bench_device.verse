# The same four programs as sprout_bench.spr, for Unreal Editor for Fortnite (UEFN).
# NOT COMPILED BY US: Verse only runs inside UEFN, so this was written from Epic's documentation.
#
# To run: UEFN > Verse > Verse Explorer > add a file with this content to your project, Build
# Verse Code, drag "sprout_bench_device" into the level, Launch Session, start the game. The
# Output Log then has a "VerseProfile" line in milliseconds for each program, and its answer,
# which must match sprout_bench.spr. Sizes are small because UEFN stops code that runs too long.

using { /Fortnite.com/Devices }
using { /Verse.org/Simulation }
using { /UnrealEngine.com/Temporary/Diagnostics }

sprout_bench_device := class(creative_device):

    Fib(N:int):int =
        if (N < 2):
            N
        else:
            Fib(N - 1) + Fib(N - 2)

    Sieve(N:int):int =
        var Flags:[]logic = for (K := 0..N): true
        var Count:int = 0
        for (I := 2..N):
            if (Flags[I]?):
                set Count += 1
                var J:int = I * I
                loop:
                    if (J > N):
                        break
                    if (set Flags[J] = false) {}
                    set J += I
        Count

    Mandelbrot(Size:int, Iters:int):int =
        var Inside:int = 0
        Scale:float = Size * 1.0
        for (PY := 0..Size - 1, PX := 0..Size - 1):
            CX:float = PX * 3.0 / Scale - 2.0
            CY:float = PY * 2.0 / Scale - 1.0
            var X:float = 0.0
            var Y:float = 0.0
            var K:int = 0
            loop:
                if (K >= Iters):
                    break
                if (X * X + Y * Y > 4.0):
                    break
                T:float = X * X - Y * Y + CX
                set Y = 2.0 * X * Y + CY
                set X = T
                set K += 1
            if (K = Iters):
                set Inside += 1
        Inside

    Lcg(N:int):int =
        var Seed:int = 42
        for (K := 1..N):
            if (Next := Mod[Seed * 16807, 2147483647]):
                set Seed = Next
        Seed

    OnBegin<override>()<suspends>:void =
        A := profile("fib 20"):
            Fib(20)
        Print("fib {A}")
        Sleep(1.0)
        B := profile("sieve 5000"):
            Sieve(5000)
        Print("sieve {B}")
        Sleep(1.0)
        C := profile("mandelbrot 60x60x50"):
            Mandelbrot(60, 50)
        Print("mandelbrot {C}")
        Sleep(1.0)
        D := profile("lcg 50000"):
            Lcg(50000)
        Print("lcg {D}")

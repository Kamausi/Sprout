# The seven programs of ../programs in Perl: perl bench.pl NAME
use strict; use warnings; use POSIX 'floor'; no warnings 'recursion';
sub fib { my $n = shift; return $n < 2 ? $n : fib($n - 1) + fib($n - 2) }
sub sieve { my $n = 20000000; my $f = "\1" x ($n + 1); my $c = 0; for my $i (2 .. $n) { if (vec($f, $i, 8)) { $c++; for (my $j = $i * $i; $j <= $n; $j += $i) { vec($f, $j, 8) = 0 } } } return $c }
sub mandelbrot { my $in = 0; for my $py (0 .. 999) { for my $px (0 .. 999) { my ($cx, $cy, $x, $y, $k) = ($px * 3 / 1000 - 2, $py * 2 / 1000 - 1, 0, 0, 0); while ($k < 200 && $x * $x + $y * $y <= 4) { my $t = $x * $x - $y * $y + $cx; $y = 2 * $x * $y + $cy; $x = $t; $k++ } $in++ if $k == 200 } } return $in }
my (@m, @x, @y, @z, @vx, @vy, @vz);
sub energy { my $e = 0; for my $i (0 .. 4) { $e += 0.5 * $m[$i] * ($vx[$i] * $vx[$i] + $vy[$i] * $vy[$i] + $vz[$i] * $vz[$i]); for my $j ($i + 1 .. 4) { my ($a, $b, $c) = ($x[$i] - $x[$j], $y[$i] - $y[$j], $z[$i] - $z[$j]); $e -= $m[$i] * $m[$j] / sqrt($a * $a + $b * $b + $c * $c) } } return $e }
sub nbody { @m = (1.0, 0.000954791938424326609, 0.000285885980666130812, 0.0000436624404335156298, 0.0000515138902046611451); @x = (0.0, 4.84143144246472090, 8.34336671824457987, 12.8943695621391310, 15.3796971148509165); @y = (0.0, -1.16032004402742839, 4.12479856412430479, -15.1111514016986312, -25.9193146099879641); @z = (0.0, -0.103622044471123109, -0.403523417114321381, -0.223307578892655734, 0.179258772950371181); @vx = (0.0, 0.00166007664274403694, -0.00276742510726862411, 0.00296460137564761618, 0.00268067772490389322); @vy = (0.0, 0.00769901118419740425, 0.00499852801234917238, 0.00237847173959480950, 0.00162824170038242295); @vz = (0.0, -0.0000690460016972063023, 0.0000230417297573763929, -0.0000296589568540237556, -0.0000951592254519715870);
  my ($SM, $px, $py, $pz, $dt) = (4 * 3.141592653589793 * 3.141592653589793, 0, 0, 0, 0.01);
  for my $i (0 .. 4) { $m[$i] *= $SM; $vx[$i] *= 365.24; $vy[$i] *= 365.24; $vz[$i] *= 365.24; $px += $vx[$i] * $m[$i]; $py += $vy[$i] * $m[$i]; $pz += $vz[$i] * $m[$i] }
  $vx[0] = -$px / $SM; $vy[0] = -$py / $SM; $vz[0] = -$pz / $SM; my $e0 = energy();
  for (1 .. 2000000) {
    for my $i (0 .. 4) { for my $j ($i + 1 .. 4) { my $a = $x[$i] - $x[$j]; my $b = $y[$i] - $y[$j]; my $c = $z[$i] - $z[$j]; my $d = $a * $a + $b * $b + $c * $c; my $g = $dt / ($d * sqrt($d)); $vx[$i] -= $a * $m[$j] * $g; $vy[$i] -= $b * $m[$j] * $g; $vz[$i] -= $c * $m[$j] * $g; $vx[$j] += $a * $m[$i] * $g; $vy[$j] += $b * $m[$i] * $g; $vz[$j] += $c * $m[$i] * $g } }
    for my $i (0 .. 4) { $x[$i] += $dt * $vx[$i]; $y[$i] += $dt * $vy[$i]; $z[$i] += $dt * $vz[$i] } }
  return sprintf('[%d, %d]', floor($e0 * 1e9 + 0.5), floor(energy() * 1e9 + 0.5)) }
sub numbers { my @a; my $s = 42; for (1 .. 3000000) { $s = $s * 16807 % 2147483647; push @a, $s } return \@a }
sub check { my $a = shift; my $c = 0; for (my $i = 0; $i < @$a; $i += 1000) { $c = ($c + $a->[$i]) % 1000000007 } for my $i (1 .. $#$a) { exit 1 if $a->[$i - 1] > $a->[$i] } return $c }
sub qs { my ($a, $l, $h) = @_; while ($l < $h) { my ($p, $i, $j) = ($a->[($l + $h) >> 1], $l, $h); while ($i <= $j) { $i++ while $a->[$i] < $p; $j-- while $a->[$j] > $p; if ($i <= $j) { @$a[$i, $j] = @$a[$j, $i]; $i++; $j-- } } if ($j - $l < $h - $i) { qs($a, $l, $j); $l = $i } else { qs($a, $i, $h); $h = $j } } }
sub words { my @v = qw(time person year way day thing man world life hand part child eye woman place work week case point government company number group problem fact); my %c; my $s = 7; for (1 .. 2000000) { $s = $s * 16807 % 2147483647; $c{$v[$s % @v] . ($s % 97)}++ } my $b = 0; for (values %c) { $b = $_ if $_ > $b } return keys(%c) * 100000 + $b }
my $p = $ARGV[0]; my $r;
print fib(32) if $p eq 'fib'; print sieve() if $p eq 'sieve'; print mandelbrot() if $p eq 'mandelbrot'; print nbody() if $p eq 'nbody'; print words() if $p eq 'words';
if ($p eq "quicksort") { $r = numbers(); qs($r, 0, $#$r); print check($r) } if ($p eq "sort") { $r = numbers(); @$r = sort { $a <=> $b } @$r; print check($r) }

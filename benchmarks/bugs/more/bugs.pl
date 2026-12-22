use strict; use warnings;
sub average { my ($x, $y) = @_; return int(($x + $y) / 2) }
sub last_of { my @xs = @_; return $xs[@xs] }
sub mean { my ($total, $count) = @_; return $total / $count }
sub walk { my ($n, $step) = @_; my ($i, $steps) = (0, 0); while ($i < $n) { $i += $step; $steps++ } return $steps }
my $b = $ARGV[0]; my $zero = @ARGV - 1; my $big = 9000000000000000001 + $zero;
printf "%s\n", $b eq 'overflow' ? sprintf('%d', average($big, $big)) : $b eq 'bounds' ? last_of(1, 2, 3) + 1 : $b eq 'divzero' ? mean(10, $zero) : walk(10, $zero);

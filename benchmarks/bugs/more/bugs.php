<?php
function average($a, $b) { return intdiv($a + $b, 2); }
function last($xs) { return $xs[count($xs)]; }
function mean($total, $count) { return intdiv($total, $count); }
function walk($n, $step) { $i = 0; $steps = 0; while ($i < $n) { $i += $step; $steps++; } return $steps; }
$zero = $argc - 2; $big = 9000000000000000000 + $zero; $b = $argv[1];
var_dump($b == 'overflow' ? average($big, $big) : ($b == 'bounds' ? last([1, 2, 3]) : ($b == 'divzero' ? mean(10, $zero) : walk(10, $zero))));

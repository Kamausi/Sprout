% The seven programs of ../programs in Octave (MATLAB's language): octave-cli bench.m NAME
1;
function r = fib(n) if n < 2 r = n; else r = fib(n - 1) + fib(n - 2); end, end
function c = sieve() n = 20000000; f = true(1, n); c = 0; for i = 2:n if f(i) c++; f(i * i:i:n) = false; end, end, end
function n = mandelbrot() n = 0; [px, py] = meshgrid(0:999, 0:999); cx = px * 3 / 1000 - 2; cy = py * 2 / 1000 - 1; x = zeros(1000); y = x; in = true(1000); for k = 1:200 in &= x .* x + y .* y <= 4; t = x .* x - y .* y + cx; y = 2 * x .* y + cy; x = t; x(!in) = 9; y(!in) = 9; end, n = sum(in(:)); end
function a = numbers() a = zeros(1, 3000000); s = 42; for i = 1:3000000 s = mod(s * 16807, 2147483647); a(i) = s; end, end
function c = check(a) if !issorted(a) exit(1); end, c = 0; for i = 1:1000:numel(a) c = mod(c + a(i), 1000000007); end, end
switch argv(){end} case 'fib' r = fib(32); case 'sieve' r = sieve(); case 'mandelbrot' r = mandelbrot(); case 'sort' r = check(sort(numbers())); otherwise exit(2); end
printf('%.0f\n', r);

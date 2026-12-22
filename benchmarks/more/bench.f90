! The seven programs of ../programs in Fortran: ./bench NAME
module bench
  implicit none
  integer, parameter :: I = selected_int_kind(18), D = kind(1d0)
  character(10), parameter :: vocab(25) = [character(10) :: "time", "person", "year", "way", "day", "thing", "man", "world", "life", "hand", "part", "child", "eye", "woman", "place", "work", "week", "case", "point", "government", "company", "number", "group", "problem", "fact"]
contains
  recursive integer(I) function fib(n) result(r)
    integer(I), intent(in) :: n
    if (n < 2) then; r = n; else; r = fib(n - 1) + fib(n - 2); end if
  end function
  integer(I) function sieve() result(c)
    integer(I) :: n = 20000000, k, j
    integer(1), allocatable :: f(:)
    allocate(f(0:n)); f = 1; c = 0
    do k = 2, n
      if (f(k) /= 0) then
        c = c + 1
        do j = k * k, n, k; f(j) = 0; end do
      end if
    end do
  end function
  integer(I) function mandelbrot() result(c)
    integer :: px, py, k
    real(D) :: cx, cy, x, y, t
    c = 0
    do py = 0, 999; do px = 0, 999
      cx = px * 3d0 / 1000 - 2; cy = py * 2d0 / 1000 - 1; x = 0; y = 0; k = 0
      do while (k < 200)
        if (x * x + y * y > 4) exit
        t = x * x - y * y + cx; y = 2 * x * y + cy; x = t; k = k + 1
      end do
      if (k == 200) c = c + 1
    end do; end do
  end function
  real(D) function energy(m, x, y, z, vx, vy, vz) result(e)
    real(D), intent(in), dimension(5) :: m, x, y, z, vx, vy, vz
    integer :: k, j
    e = 0
    do k = 1, 5
      e = e + 0.5d0 * m(k) * (vx(k) * vx(k) + vy(k) * vy(k) + vz(k) * vz(k))
      do j = k + 1, 5
        e = e - m(k) * m(j) / sqrt((x(k) - x(j))**2 + (y(k) - y(j))**2 + (z(k) - z(j))**2)
      end do
    end do
  end function
  subroutine nbody()
    real(D) :: SM, p(3), e0, dt, a, b, c, q, g
    real(D), dimension(5) :: m, x, y, z, vx, vy, vz
    integer :: s, k, j
    m = [1.0d0, 0.000954791938424326609d0, 0.000285885980666130812d0, 0.0000436624404335156298d0, 0.0000515138902046611451d0]; x = [0.0d0, 4.84143144246472090d0, 8.34336671824457987d0, 12.8943695621391310d0, 15.3796971148509165d0]; y = [0.0d0, -1.16032004402742839d0, 4.12479856412430479d0, -15.1111514016986312d0, -25.9193146099879641d0]; z = [0.0d0, -0.103622044471123109d0, -0.403523417114321381d0, -0.223307578892655734d0, 0.179258772950371181d0]
    vx = [0.0d0, 0.00166007664274403694d0, -0.00276742510726862411d0, 0.00296460137564761618d0, 0.00268067772490389322d0]; vy = [0.0d0, 0.00769901118419740425d0, 0.00499852801234917238d0, 0.00237847173959480950d0, 0.00162824170038242295d0]; vz = [0.0d0, -0.0000690460016972063023d0, 0.0000230417297573763929d0, -0.0000296589568540237556d0, -0.0000951592254519715870d0]
    SM = 4 * 3.141592653589793d0 * 3.141592653589793d0; dt = 0.01d0
    m = m * SM; vx = vx * 365.24d0; vy = vy * 365.24d0; vz = vz * 365.24d0; p = 0
    do k = 1, 5; p(1) = p(1) + vx(k) * m(k); p(2) = p(2) + vy(k) * m(k); p(3) = p(3) + vz(k) * m(k); end do
    vx(1) = -p(1) / SM; vy(1) = -p(2) / SM; vz(1) = -p(3) / SM; e0 = energy(m, x, y, z, vx, vy, vz)
    do s = 1, 2000000
      do k = 1, 5; do j = k + 1, 5
        a = x(k) - x(j); b = y(k) - y(j); c = z(k) - z(j); q = a * a + b * b + c * c; g = dt / (q * sqrt(q))
        vx(k) = vx(k) - a * m(j) * g; vy(k) = vy(k) - b * m(j) * g; vz(k) = vz(k) - c * m(j) * g
        vx(j) = vx(j) + a * m(k) * g; vy(j) = vy(j) + b * m(k) * g; vz(j) = vz(j) + c * m(k) * g
      end do; end do
      do k = 1, 5; x(k) = x(k) + dt * vx(k); y(k) = y(k) + dt * vy(k); z(k) = z(k) + dt * vz(k); end do
    end do
    print '(a,i0,a,i0,a)', '[', floor(e0 * 1d9 + 0.5d0, I), ', ', floor(energy(m, x, y, z, vx, vy, vz) * 1d9 + 0.5d0, I), ']'
  end subroutine
  recursive subroutine qs(a, lo, hi)
    integer(I), intent(inout) :: a(:)
    integer(I), value :: lo, hi
    integer(I) :: p, t, k, j
    do while (lo < hi)
      p = a((lo + hi) / 2); k = lo; j = hi
      do while (k <= j)
        do while (a(k) < p); k = k + 1; end do
        do while (a(j) > p); j = j - 1; end do
        if (k <= j) then; t = a(k); a(k) = a(j); a(j) = t; k = k + 1; j = j - 1; end if
      end do
      if (j - lo < hi - k) then; call qs(a, lo, j); lo = k; else; call qs(a, k, hi); hi = j; end if
    end do
  end subroutine
  integer(I) function quicksort() result(c)
    integer(I), allocatable :: a(:)
    integer(I) :: s = 42, k, n = 3000000
    allocate(a(n)); c = 0
    do k = 1, n; s = mod(s * 16807, 2147483647_I); a(k) = s; end do
    call qs(a, 1_I, n)
    do k = 1, n, 1000; c = mod(c + a(k), 1000000007_I); end do
    do k = 2, n; if (a(k - 1) > a(k)) stop 1; end do
  end function
end module
program run
  use bench
  character(20) :: p
  call get_command_argument(1, p)
  select case (p)
    case ('fib'); print '(i0)', fib(32_I)
    case ('sieve'); print '(i0)', sieve()
    case ('mandelbrot'); print '(i0)', mandelbrot()
    case ('nbody'); call nbody()
    case ('quicksort'); print '(i0)', quicksort()
    case default; print '(a)', 'none'   ! no sort and no map come with the language
  end select
end program

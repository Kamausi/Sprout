module m
  implicit none
  integer, parameter :: I = selected_int_kind(18)
contains
  integer(I) function average(a, b); integer(I), intent(in) :: a, b; average = (a + b) / 2; end function
  integer(I) function last(xs); integer(I), intent(in) :: xs(:); last = xs(size(xs) + 1); end function
  integer(I) function mean(total, count); integer(I), intent(in) :: total, count; mean = total / count; end function
  integer(I) function walk(n, step)
    integer(I), intent(in) :: n, step
    integer(I) :: k
    k = 0; walk = 0
    do while (k < n); k = k + step; walk = walk + 1; end do
  end function
end module
program bugs
  use m
  character(20) :: b
  integer(I) :: zero, big
  call get_command_argument(1, b); zero = command_argument_count() - 1; big = 9000000000000000000_I + zero
  select case (b)
    case ('overflow'); print '(i0)', average(big, big)
    case ('bounds'); print '(i0)', last([1_I, 2_I, 3_I])
    case ('divzero'); print '(i0)', mean(10_I, zero)
    case default; print '(i0)', walk(10_I, zero)
  end select
end program

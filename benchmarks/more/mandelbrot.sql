-- The Mandelbrot picture as a query (SQLite): one row per pixel and round
with recursive n(i) as (select 0 union all select i + 1 from n where i < 999),
  z(cx, cy, x, y, k) as (select a.i * 3.0 / 1000 - 2, b.i * 2.0 / 1000 - 1, 0.0, 0.0, 0 from n a, n b
    union all select cx, cy, x * x - y * y + cx, 2 * x * y + cy, k + 1 from z where k < 200 and x * x + y * y <= 4)
select count(*) from z where k = 200;

-- Sorting 3 million numbers and adding up every 1000th, in SQL (SQLite)
with recursive g(i, s) as (select 0, 42 * 16807 % 2147483647 union all select i + 1, s * 16807 % 2147483647 from g where i < 2999999),
  o as (select s, row_number() over (order by s) - 1 as n from g)
select sum(s) % 1000000007 from o where n % 1000 = 0;

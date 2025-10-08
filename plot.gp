F = 'txs.txt'

set datafile separator comma
set key off
set xlabel "x"
set ylabel "y"
set grid

plot F using 1:2 with points pt 7 ps 1.2

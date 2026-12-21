#!/bin/bash
# sheet.sh <out> <img...>: contact sheet, 2 columns, 960 px wide each
o=$1; shift; n=$#; in=(); f=""; for((i=0;i<n;i++)); do in+=(-i "${@:$((i+1)):1}"); f+="[$i]scale=960:-1[v$i];"; done
l=""; for((i=0;i<n;i++)); do x=$((i%2*960)); y=$((i/2*540)); l+="${x}_${y}|"; f+=""; done; v=""; for((i=0;i<n;i++)); do v+="[v$i]"; done
ffmpeg -v error -y "${in[@]}" -filter_complex "${f}${v}xstack=inputs=$n:layout=${l%|}:fill=black" -frames:v 1 "$o"

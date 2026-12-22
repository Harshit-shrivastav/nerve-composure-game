#!/usr/bin/env bash
# Builds the demo video from the captured frame sequence.
set -e
cd /downloads/nerve-demo
FONT=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf
FONT2=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf

ffmpeg -v error -framerate 20 -i frames/f%05d.jpg -vf "scale=1280:800,fps=20" -c:v libx264 -pix_fmt yuv420p -crf 21 main.mp4 -y

ffmpeg -v error -f lavfi -i "color=c=0x08090b:s=1280x800:d=3.2:r=20" -vf "drawtext=fontfile=$FONT:text='NERVE':fontcolor=0xC6FF3D:fontsize=96:x=(w-text_w)/2:y=300,drawtext=fontfile=$FONT2:text='a composure game measured with a camera':fontcolor=0x9AA3AC:fontsize=32:x=(w-text_w)/2:y=420,drawtext=fontfile=$FONT2:text='Presage SmartSpectra SDK':fontcolor=0x5A636C:fontsize=24:x=(w-text_w)/2:y=470" -c:v libx264 -pix_fmt yuv420p title.mp4 -y

ffmpeg -v error -i main.mp4 -vf "drawtext=fontfile=$FONT2:text='Pulse and breathing measured from the camera, on device':fontcolor=white:fontsize=26:box=1:boxcolor=0x000000C0:boxborderw=14:x=40:y=h-70:enable='between(t,0,6)',drawtext=fontfile=$FONT2:text='Composure score built from live readings':fontcolor=white:fontsize=26:box=1:boxcolor=0x000000C0:boxborderw=14:x=40:y=h-70:enable='gte(t,80)'" -c:v libx264 -pix_fmt yuv420p -crf 21 body.mp4 -y

ffmpeg -v error -f lavfi -i "color=c=0x08090b:s=1280x800:d=5:r=20" -vf "drawtext=fontfile=$FONT:text='Nerve':fontcolor=0xC6FF3D:fontsize=64:x=(w-text_w)/2:y=300,drawtext=fontfile=$FONT2:text='github.com/Harshit-shrivastav/nerve-composure-game':fontcolor=0xE6EAEE:fontsize=28:x=(w-text_w)/2:y=400,drawtext=fontfile=$FONT2:text='Wellness only. Not a medical device.':fontcolor=0x6A737C:fontsize=22:x=(w-text_w)/2:y=460" -c:v libx264 -pix_fmt yuv420p end.mp4 -y

printf "file 'title.mp4'\nfile 'body.mp4'\nfile 'end.mp4'\n" > list.txt
ffmpeg -v error -f concat -safe 0 -i list.txt -c copy /downloads/nerve-demo.mp4 -y
ffprobe -v error -show_entries format=duration,size:stream=width,height,r_frame_rate -of default=noprint_wrappers=1 /downloads/nerve-demo.mp4

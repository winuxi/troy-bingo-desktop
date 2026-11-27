#!/bin/bash

BASE_URL="https://africabingo.org/shops/audio/AF"  # Replace with the actual URL

for i in {1..75}; do
    wget "${BASE_URL}${i}.mp3"
done
#!/bin/bash

# Loop through the range from 2 to 75
for i in $(seq 2 75); do
    OLD_NAME="AF${i}.mp3"
    NEW_NAME="${i}.wav"
    
    # Check if the old file exists in the current directory
    if [[ -f "$OLD_NAME" ]]; then
        mv "$OLD_NAME" "$NEW_NAME"
        echo "Renamed: $OLD_NAME to $NEW_NAME"
    else
        echo "File not found: $OLD_NAME"
    fi
done
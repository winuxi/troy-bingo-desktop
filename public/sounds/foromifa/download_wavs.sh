#!/bin/bash

BASE_URL="https://fundishabet.com/foromifa/"  # Replace with the actual URL

for i in {1..75}; do
    wget "${BASE_URL}${i}.wav"
done
#!/bin/bash

# Quick Start Script for Remote Fedora

set -e

echo "🚀 Remote Fedora - Quick Start"
echo "=============================="
echo ""

# Check Node.js
if ! command -v node &> /dev/null; then
    echo "❌ Node.js not found. Please install Node.js 16+"
    exit 1
fi

echo "✓ Node.js $(node --version)"

# Check npm
if ! command -v npm &> /dev/null; then
    echo "❌ npm not found"
    exit 1
fi

echo "✓ npm $(npm --version)"

# Install dependencies
echo ""
echo "📦 Installing dependencies..."
npm install --silent

# Check SSH key
echo ""
echo "🔑 Checking SSH setup..."
if [ ! -f ~/.ssh/id_rsa ]; then
    echo "⚠️  SSH key not found at ~/.ssh/id_rsa"
    echo "   Generate one with: ssh-keygen -t ed25519 -f ~/.ssh/id_rsa -N \"\""
    echo ""
fi

# Start app
echo ""
echo "🎯 Starting Remote Fedora..."
echo "   - App will open in tray"
echo "   - Configure SSH settings on first run"
echo "   - Click tray icon to access controls"
echo ""

npm start

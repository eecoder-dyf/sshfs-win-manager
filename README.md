<p align="center">
  <a href="https://github.com/eecoder-dyf/sshfs-win-manager/releases/latest">
    <img src="https://img.shields.io/github/v/release/eecoder-dyf/sshfs-win-manager?sort=semver">
  </a>
  <img src="https://img.shields.io/github/downloads/evsar3/sshfs-win-manager/total">
  <img src="https://img.shields.io/github/issues-raw/evsar3/sshfs-win-manager/bug?color=red">
  <a href="https://www.paypal.com/cgi-bin/webscr?cmd=_s-xclick&hosted_button_id=HXZUJ8WX47238" style="margin-left: 50px; vertical-align: middle;">
    <img src="https://www.paypalobjects.com/en_US/i/btn/btn_donate_LG.gif" alt="Donate" title="PayPal - The safer, easier way to pay online!">
  </a>
</p>

# SSHFS-Win Manager

## Introduction 
SSHFS-Win Manager is a GUI (graphics user interface) for SSHFS on Windows (comming soon for other platforms).

> Forked from [evsar3/sshfs-win-manager](https://github.com/evsar3/sshfs-win-manager), originally created by [Evandro Araújo (@evsar3)](https://github.com/evsar3).

## Installation
**Step 1**  

Install SSHFS-Win on your Windows computer.  
Follow their [installation instructions](https://github.com/billziss-gh/sshfs-win/blob/master/README.md) before continuing.  

**Step 2**  

Once SSHFS-Win is installed, [**download the latest sshfs-win-manager**](https://github.com/eecoder-dyf/sshfs-win-manager/releases/latest) from the [releases](https://github.com/eecoder-dyf/sshfs-win-manager/releases) section and install it.  

**Step 3**  

Add your connections and enjoy!

## Features

- Electron-based application. [Electron](https://github.com/electron/electron) is the same engine that powers [Visual Studio Code](https://github.com/microsoft/vscode), [Discord](https://discordapp.com/), [GitKraken](https://www.gitkraken.com/) and [many more](https://www.electronjs.org/apps).

- User-friendly and intuitive interface

- Multiple authentication methods: 
  - Password<sup>1</sup>
  - Private Key (without password)
  - Ask for password

- Startup with Windows
- Close to system tray
- Quick debug tool
- Supports advanced command line params
- Easily duplicate connections
- Import connections from `~/.ssh/config` (HostName, User, Port, IdentityFile, ProxyJump, Include)
- Jump from remote server paths to mapped local drives (`Ctrl+Alt+G` or tray menu)
- Optional Explorer context menu on mounted drives: Copy Remote Path & Open Remote Path in SSH (auto-cleaned on exit)
- Reorder connections
- Connection debug log

## Screenshots
![v1.4.0 New Features Demo](docs/demo-v1.4.0.gif)  
*v1.4.0 New Features: Import `~/.ssh/config`, Go to Remote Path, and Explorer Context Menu (Copy Remote Path / Open in SSH)*

![Main Window](https://user-images.githubusercontent.com/1992754/179056109-a0df5872-f187-40b1-895c-9ef57abd5fe7.png)  
*Main Window*

![Add Connection](https://user-images.githubusercontent.com/1992754/179056126-0f767346-fe93-48fc-9ceb-3514b0b7b386.png)  
*Add & edit connections*

![Open mounted drive](https://user-images.githubusercontent.com/1992754/179056142-3d368a65-f9c6-4232-86d6-bb8db6eff556.png)  
*Explore mounted drive*

![System tray](https://user-images.githubusercontent.com/1992754/179056152-9a7088c4-f23a-4c0d-b70b-1ccf879897fb.png)  
*Close to system tray*

## Bugs & help
If you have any question or a bug report please open a [new issue](https://github.com/evsar3/sshfs-win-manager/issues/new)

## Contributing
If you want to contribute with this project, please see the [contributing guide-lines](https://github.com/evsar3/sshfs-win-manager/blob/master/CONTRIBUTING.md)  
If you just want to build or compile this project see instructions [here](https://github.com/evsar3/sshfs-win-manager/blob/master/CONTRIBUTING.md#building-and-compiling)

## Donation
If you like this project, please consider [making a donation](https://www.paypal.com/cgi-bin/webscr?cmd=_s-xclick&hosted_button_id=HXZUJ8WX47238). 100% of the founds will be revert for <u>charity</u>.

## Notes
<sup>1</sup> This software stores your password in a plain json file. If there is any concerns on storing your password that way, please use one of the other authentication methods. See issue #28

## License
MIT License

Copyright (c) 2020 Evandro Araújo

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

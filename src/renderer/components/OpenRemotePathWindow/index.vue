<template>
  <Window title="Open Remote Path">
    <div class="wrap">
      <div class="form-item">
        <label>Remote Server Path</label>
        <input
          ref="pathInput"
          type="text"
          autofocus
          placeholder="eg. user@host:/home/alice/project, alias:~/dir, or /home/alice/file.txt"
          v-model="remotePath"
          @keyup.enter="openFirst"
          @keyup.esc="cancel"
        >
      </div>

      <div v-if="error" class="error-msg">{{error}}</div>

      <div class="results">
        <div v-if="!remotePath.trim()" class="hint">
          Paste a server path to jump straight to its mapped drive in Explorer.<br>
          Shortcut: Ctrl+Alt+G · Folders open directly · Files are highlighted
        </div>

        <div v-else-if="!resolution.parsed" class="hint">
          Enter a path such as <code>user@host:/path</code>, <code>alias:~/path</code>, or <code>/path</code>.
        </div>

        <div v-else-if="allCount === 0" class="hint">
          No matching connection found for this path.
        </div>

        <div
          v-for="item in resolution.matches"
          :key="'connected-' + item.conn.uuid"
          class="result-item"
          @click="openLocal(item.localPath)"
        >
          <div class="info">
            <div class="title">
              {{item.conn.name}}
              <span class="tag connected">{{item.drive}}</span>
            </div>
            <div class="local">{{item.localPath}}</div>
          </div>
          <button class="btn default small" @click.stop="openLocal(item.localPath)">Open</button>
        </div>

        <div
          v-for="item in resolution.disconnectedMatches"
          :key="'disc-' + item.conn.uuid"
          class="result-item disconnected"
        >
          <div class="info">
            <div class="title">
              {{item.conn.name}}
              <span class="tag">disconnected</span>
            </div>
            <div class="local">{{item.conn.user}}@{{item.conn.host}}:{{item.remotePath}}</div>
          </div>
          <button class="btn small" @click.stop="connectAndOpen(item)">Connect &amp; Open</button>
        </div>
      </div>

      <div class="footer">
        <button class="btn" @click="cancel">Close</button>
      </div>
    </div>
  </Window>
</template>

<script>
import fs from 'fs'
import { ipcRenderer } from 'electron'
import { require as remoteRequire } from '@electron/remote'

import { resolveRemoteToLocal } from '@/RemotePathMapper'

import Window from '@/components/Window'

const windowManager = remoteRequire('electron-window-manager')

export default {
  name: 'open-remote-path-window',

  components: {
    Window
  },

  computed: {
    connections () {
      return this.$store.state.Data.connections
    },

    resolution () {
      return resolveRemoteToLocal(this.remotePath, this.connections)
    },

    allCount () {
      return this.resolution.matches.length + this.resolution.disconnectedMatches.length
    }
  },

  methods: {
    openFirst () {
      if (this.resolution.matches.length === 1) {
        this.openLocal(this.resolution.matches[0].localPath)
      } else if (this.resolution.matches.length === 0 && this.resolution.disconnectedMatches.length === 1) {
        this.connectAndOpen(this.resolution.disconnectedMatches[0])
      }
    },

    async openLocal (localPath) {
      this.error = ''

      try {
        fs.statSync(localPath)
      } catch (err) {
        this.error = `Path not found on mounted drive: ${localPath}`
        return
      }

      const result = await ipcRenderer.invoke('open-local-path', localPath)

      if (result && !result.ok) {
        this.error = result.error || `Could not open path: ${localPath}`
        return
      }

      windowManager.closeCurrent()
    },

    connectAndOpen (item) {
      windowManager.bridge.emit('main-window-message', {
        message: 'connect-and-open-remote',
        uuid: item.conn.uuid,
        relativePath: item.relativePath
      })

      windowManager.closeCurrent()
    },

    cancel () {
      windowManager.closeCurrent()
    }
  },

  watch: {
    remotePath () {
      this.error = ''
    }
  },

  data () {
    return {
      remotePath: '',
      error: ''
    }
  },

  mounted () {
    if (this.$route.query && this.$route.query.path) {
      this.remotePath = this.$route.query.path
    }

    this.$nextTick(() => {
      if (this.$refs.pathInput) {
        this.$refs.pathInput.focus()
        this.$refs.pathInput.select()
      }
    })
  }
}
</script>

<style lang="less" scoped>
.wrap {
  padding: 15px 20px;

  .error-msg {
    color: #ff6b6b;
    font-size: 9.5pt;
    margin-top: 2px;
  }

  .results {
    height: 175px;
    overflow: auto;
    margin-top: 8px;
    border: 1px solid fade(contrast(@main-color), 5%);

    .hint {
      padding: 20px 14px;
      text-align: center;
      line-height: 1.6;
      font-size: 9.5pt;
      color: fade(contrast(@main-color), 40%);

      code {
        color: fade(contrast(@main-color), 70%);
        font-family: 'Consolas', 'Courier New', monospace;
      }
    }

    .result-item {
      display: flex;
      align-items: center;
      padding: 10px 12px;
      border-bottom: 1px solid fade(contrast(@main-color), 5%);
      cursor: pointer;

      &:hover {
        background: fade(contrast(@main-color), 3%);
      }

      &.disconnected {
        opacity: 0.75;
        cursor: default;
      }

      .info {
        flex: 1;
        min-width: 0;
        margin-right: 10px;

        .title {
          font-size: 11pt;
          color: contrast(@main-color);

          .tag {
            font-size: 8pt;
            padding: 1px 6px;
            margin-left: 5px;
            border-radius: 10px;
            background: fade(contrast(@main-color), 10%);

            &.connected {
              background: @success-color;
              color: contrast(@success-color);
            }
          }
        }

        .local {
          font-size: 9pt;
          color: fade(contrast(@main-color), 55%);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          margin-top: 2px;
        }
      }

      button.small {
        min-width: 72px;
        padding: 5px 12px;
        margin: 0;
        font-size: 9pt;
      }
    }
  }

  .footer {
    position: fixed;
    bottom: 0;
    left: 0;
    right: 0;
    padding: 15px;
    text-align: right;
  }
}
</style>

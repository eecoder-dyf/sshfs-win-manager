<template>
  <Window title="Import from SSH Config">
    <div class="wrap">
      <div class="form-row">
        <div class="form-item">
          <label>SSH config file</label>
          <input type="text" v-model="configPath" @change="load" @keyup.enter="load">
        </div>
        <div class="form-item" style="flex: 0">
          <button class="btn icon-btn" style="margin-top: 23px" @click="selectConfigFile" v-tooltip="'Select config file'">
            <Icon icon="openFolder"/>
          </button>
        </div>
      </div>

      <div class="form-item">
        <label>Remote path for imported connections (~ = home directory)</label>
        <input type="text" placeholder="eg. ~ or /home/john" v-model="remotePath">
      </div>

      <div class="list-header">
        <label class="check">
          <input type="checkbox" :checked="allSelected" :disabled="selectableHosts.length === 0" @change="toggleAll($event.target.checked)">
          Select all
        </label>
        <span class="count">{{hosts.length}} host(s) found</span>
      </div>

      <div class="host-list">
        <div v-if="error" class="message error">{{error}}</div>
        <div v-else-if="hosts.length === 0" class="message">No hosts found in this file</div>

        <label v-for="host in hosts" :key="host.alias" class="host" :class="{ disabled: host.existing }">
          <input type="checkbox" v-model="selected" :value="host.alias" :disabled="host.existing">
          <div class="info">
            <div class="title">
              {{host.alias}}
              <span v-if="host.existing" class="tag">already added</span>
            </div>
            <div class="details">{{host.user}}@{{host.hostName}}:{{host.port}}</div>
            <div v-if="host.jumpHosts && host.jumpHosts.length > 0" class="details">
              Via: {{formatJumpHosts(host.jumpHosts)}}
            </div>
            <div class="details">
              <template v-if="host.identityFile">Key: {{host.identityFile}}</template>
              <template v-else>Password (ask on connect)</template>
            </div>
            <div v-for="(warning, i) in host.warnings" :key="i" class="warning">{{warning}}</div>
          </div>
        </label>
      </div>

      <div class="footer">
        <button class="btn" @click="cancel">Cancel</button>
        <button class="btn default" :disabled="selected.length === 0" @click="importSelected">Import ({{selected.length}})</button>
      </div>
    </div>
  </Window>
</template>

<script>
import { dialog, require as remoteRequire } from '@electron/remote'
import { v4 as uuid } from 'uuid'

import { parseSshConfig, defaultSshConfigPath } from '@/SshConfigParser'

import Window from '@/components/Window'
import Icon from '@/components/Icon'

const windowManager = remoteRequire('electron-window-manager')

export default {
  name: 'import-ssh-config-window',

  components: {
    Window,
    Icon
  },

  methods: {
    load () {
      this.error = null
      this.selected = []

      try {
        const connections = this.$store.state.Data.connections

        this.hosts = parseSshConfig(this.configPath).map(host => ({
          ...host,
          existing: connections.some(conn =>
            conn.name === host.alias ||
            (String(conn.host).toLowerCase() === host.hostName.toLowerCase() &&
              conn.user === host.user &&
              parseInt(conn.port) === host.port)
          )
        }))
      } catch (error) {
        this.hosts = []
        this.error = error.code === 'ENOENT'
          ? `File not found: ${this.configPath}`
          : `Could not read SSH config: ${error.message}`
      }
    },

    selectConfigFile () {
      const file = dialog.showOpenDialogSync({
        title: 'Select SSH config file',
        properties: ['openFile'],
        defaultPath: this.configPath
      })

      if (file && file.length > 0) {
        this.configPath = file[0]
        this.load()
      }
    },

    toggleAll (checked) {
      this.selected = checked ? this.selectableHosts.map(h => h.alias) : []
    },

    formatJumpHosts (jumpHosts) {
      return jumpHosts.map(h => `${h.user}@${h.host}:${h.port}`).join(' → ')
    },

    toConnection (host) {
      return {
        uuid: uuid(),
        name: host.alias,
        host: host.hostName,
        port: host.port,
        user: host.user,
        folder: this.remotePath.trim() || '~',
        authType: host.identityFile ? 'key-file' : 'password-ask',
        password: '',
        keyFile: host.identityFile || process.env.USERPROFILE + '\\.ssh\\id_rsa',
        key: '',
        mountPoint: 'auto',
        preferredMountPoint: null,
        jumpHosts: (host.jumpHosts || []).map(h => ({ ...h })),
        status: 'disconnected',
        pid: 0,
        advanced: {
          customCmdlOptionsEnabled: false,
          customCmdlOptions: [],
          connectOnStartup: false,
          reconnect: false
        }
      }
    },

    importSelected () {
      this.hosts
        .filter(host => this.selected.includes(host.alias))
        .forEach(host => {
          this.$store.dispatch('ADD_CONNECTION', this.toConnection(host))
        })

      windowManager.closeCurrent()
    },

    cancel () {
      windowManager.closeCurrent()
    }
  },

  computed: {
    selectableHosts () {
      return this.hosts.filter(h => !h.existing)
    },

    allSelected () {
      return this.selectableHosts.length > 0 && this.selected.length === this.selectableHosts.length
    }
  },

  data () {
    return {
      configPath: defaultSshConfigPath(),
      remotePath: '~',
      hosts: [],
      selected: [],
      error: null
    }
  },

  mounted () {
    this.load()
  }
}
</script>

<style lang="less" scoped>
.wrap {
  padding: 15px 20px;

  .list-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px 0 5px;
    font-size: 10pt;
    color: fade(contrast(@main-color), 50%);

    .check {
      cursor: pointer;
    }
  }

  .host-list {
    height: 270px;
    overflow: auto;
    border: 1px solid fade(contrast(@main-color), 5%);

    .message {
      padding: 20px;
      text-align: center;
      color: fade(contrast(@main-color), 40%);

      &.error {
        color: #ff6b6b;
      }
    }

    .host {
      display: flex;
      align-items: flex-start;
      padding: 8px 10px;
      cursor: pointer;
      border-bottom: 1px solid fade(contrast(@main-color), 5%);

      &:hover {
        background: fade(contrast(@main-color), 3%);
      }

      &.disabled {
        opacity: 0.5;
        cursor: default;
      }

      input {
        margin: 4px 10px 0 0;
      }

      .info {
        flex: 1;
        min-width: 0;

        .title {
          color: contrast(@main-color);
          font-size: 11pt;

          .tag {
            font-size: 8pt;
            padding: 1px 6px;
            margin-left: 5px;
            border-radius: 10px;
            background: fade(contrast(@main-color), 10%);
          }
        }

        .details {
          font-size: 9pt;
          color: fade(contrast(@main-color), 50%);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .warning {
          font-size: 9pt;
          color: #f0ad4e;
        }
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

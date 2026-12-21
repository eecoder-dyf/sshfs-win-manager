<template>
  <Window :title="title">
    <div class="wrap">
      <Tabs>
        <Tab label="BASIC" active>
          <div class="form-item">
            <label>Name</label>
            <input type="text" autofocus placeholder="eg. My development server 1" v-model="conn.name">
          </div>

          <h1 class="section-title">Connection</h1>
          <div class="form-row">
            <div class="form-item">
              <label>IP/Host</label>
              <input type="text" placeholder="eg. 127.0.0.1 or my.domain.com" v-model="conn.host">
            </div>
            <div class="form-item" style="flex: 0 0 80px">
              <label>Port</label>
              <input type="text" placeholder="eg. 22" v-model.number="conn.port">
            </div>
          </div>
          <div class="form-item">
            <label>User</label>
            <input type="text" placeholder="eg. root" v-model="conn.user">
          </div>
          <div class="form-item">
            <label>Authentication method</label>
            <select v-model="conn.authType" @change="authTypeChange">
              <option value="password">Password</option>
              <option value="password-ask">Password (ask on connect)</option>
              <option value="key-file">Private Key (file)</option>
              <!-- <option value="key-input" disabled>Private Key (input)</option> -->
            </select>
          </div>
          <div v-show="conn.authType === 'password'" class="form-item">
            <label>Password</label>
            <input type="password" v-model="conn.password">
          </div>
          <div v-show="conn.authType === 'key-file'" class="form-row">
            <div class="form-item">
              <label>Key File</label>
              <input type="text" placeholder="eg. C:\Users\me\.ssh\id_rsa" v-model="conn.keyFile">
            </div>
            <div class="form-item" style="flex: 0">
              <button class="btn icon-btn" style="margin-top: 23px" @click="selectPrivateKey" v-tooltip="'Select private key'">
                <Icon icon="openFolder"/>
              </button>
            </div>
          </div>
          <div v-show="conn.authType === 'key-input'" class="form-item">
            <label>Key</label>
            <textarea placeholder="eg. ssh-rsa AAAAB3Nz..." v-model="conn.key"></textarea>
          </div>

          <h1 class="section-title">Remote</h1>
          <div class="form-item">
            <label>Path</label>
            <input type="text" placeholder="eg. ~ (home directory) or /home/john" v-model="conn.folder">
          </div>

          <h1 class="section-title">Local</h1>
          <div class="form-item">
            <label>Drive letter</label>
            <select v-model="conn.mountPoint">
              <option value="auto">Auto</option>
              <option v-for="drive in drives" :value="drive + ':'" :key="drive">{{drive}}:</option>
            </select>
          </div>
        </Tab>
        <Tab label="ADVANCED" class="advanced-tab">
          <div class="form-item">
            <SwitchLabel label="Connect on Startup" v-model="conn.advanced.connectOnStartup"/>
            <SwitchLabel label="Try to Reconnect on Connection Loss" v-model="conn.advanced.reconnect"/>
          </div>

          <div class="form-item">
            <SwitchLabel label="Custom Command Line params" v-model="conn.advanced.customCmdlOptionsEnabled"/>

            <CustomCmdlOptions v-model="conn.advanced.customCmdlOptions"/>
          </div>

          <h1 class="section-title" style="margin-top: 10px">Jump Hosts (ProxyJump)</h1>
          <div v-for="(hop, index) in conn.jumpHosts" :key="index" class="jump-host-item">
            <div class="form-row">
              <div class="form-item">
                <label>Hop {{index + 1}} Host</label>
                <input type="text" placeholder="eg. jump.example.com" v-model="hop.host">
              </div>
              <div class="form-item" style="flex: 0 0 72px">
                <label>Port</label>
                <input type="text" placeholder="22" v-model.number="hop.port">
              </div>
              <div class="form-item" style="flex: 0 0 110px">
                <label>User</label>
                <input type="text" placeholder="eg. root" v-model="hop.user">
              </div>
              <div class="form-item" style="flex: 0">
                <button class="btn icon-btn" style="margin-top: 23px" @click="removeJumpHost(index)" v-tooltip="'Remove jump host'">
                  <Icon icon="trashCan"/>
                </button>
              </div>
            </div>
            <div class="form-row">
              <div class="form-item">
                <label>Key File</label>
                <input type="text" placeholder="Optional private key path" v-model="hop.keyFile">
              </div>
              <div class="form-item" style="flex: 0">
                <button class="btn icon-btn" style="margin-top: 23px" @click="selectJumpHostKey(index)" v-tooltip="'Select private key'">
                  <Icon icon="openFolder"/>
                </button>
              </div>
            </div>
          </div>
          <button class="btn" style="margin-top: 6px" @click="addJumpHost">
            <Icon icon="plus"/>
            Add Jump Host
          </button>
        </Tab>
      </Tabs>

      <div class="footer">
        <button class="btn" @click="cancel">Cancel</button>
        <button class="btn default" @click="save">Save</button>
      </div>
    </div>
  </Window>
</template>

<script>
import { dialog, require as remoteRequire } from '@electron/remote'
import { v4 as uuid } from 'uuid'

import Window from '@/components/Window'
import Tabs from '@/components/Tabs/Tabs'
import Tab from '@/components/Tabs/Tab'
import SwitchLabel from '@/components/SwitchLabel'
import CustomCmdlOptions from './CustomCmdlOptions'
import Icon from '../Icon'

const windowManager = remoteRequire('electron-window-manager')

export default {
  name: 'add-edit-connection-window',

  components: {
    Window,
    Tabs,
    Tab,
    SwitchLabel,
    CustomCmdlOptions,
    Icon
  },

  methods: {
    cancel () {
      windowManager.closeCurrent()
    },

    save () {
      this.conn.advanced.customCmdlOptions =
        this.conn.advanced.customCmdlOptions.filter(a => a.name !== '')

      this.conn.jumpHosts = (this.conn.jumpHosts || [])
        .filter(h => h && h.host && h.host.trim() !== '')
        .map(h => ({
          name: h.name || h.host.trim(),
          host: h.host.trim(),
          port: parseInt(h.port, 10) || 22,
          user: (h.user || '').trim(),
          keyFile: (h.keyFile || '').trim()
        }))

      if (this.isEditingMode) {
        this.$store.dispatch('UPDATE_CONNECTION', this.conn)
      } else {
        this.$store.dispatch('ADD_CONNECTION', this.conn)
      }

      windowManager.closeCurrent()
    },

    authTypeChange () {
      this.conn.password = ''
      this.conn.keyFile = process.env.USERPROFILE + '\\.ssh\\id_rsa'
    },

    selectPrivateKey () {
      const file = dialog.showOpenDialogSync({
        title: 'Select private key',
        properties: ['openFile'],
        defaultPath: process.env.USERPROFILE + '\\.ssh\\'
      })

      if (file && file.length > 0) {
        this.conn.keyFile = file[0]
      }
    },

    addJumpHost () {
      if (!Array.isArray(this.conn.jumpHosts)) {
        this.$set(this.conn, 'jumpHosts', [])
      }

      this.conn.jumpHosts.push({
        name: '',
        host: '',
        port: 22,
        user: '',
        keyFile: process.env.USERPROFILE + '\\.ssh\\id_rsa'
      })
    },

    removeJumpHost (index) {
      this.conn.jumpHosts.splice(index, 1)
    },

    selectJumpHostKey (index) {
      const file = dialog.showOpenDialogSync({
        title: 'Select jump host private key',
        properties: ['openFile'],
        defaultPath: process.env.USERPROFILE + '\\.ssh\\'
      })

      if (file && file.length > 0) {
        this.$set(this.conn.jumpHosts[index], 'keyFile', file[0])
      }
    }
  },

  data () {
    return {
      isEditingMode: false,

      title: 'Add Connection',
      drives: 'DEFGHIJKLMNOPQRSTUVWXYZ',

      conn: {
        uuid: uuid(),
        name: '',
        host: '',
        port: 22,
        user: '',
        folder: '/',
        authType: 'password',
        password: '',
        keyFile: process.env.USERPROFILE + '\\.ssh\\id_rsa',
        key: '',
        mountPoint: 'auto',
        jumpHosts: [],
        status: 'disconnected',
        pid: 0,
        advanced: {
          customCmdlOptionsEnabled: false,
          customCmdlOptions: [],
          connectOnStartup: false,
          reconnect: false
        }
      }
    }
  },

  mounted () {
    if (this.$route.name === 'edit-connection') {
      this.isEditingMode = true

      this.title = 'Edit Connection'

      this.conn = this.$store.state.Data.connections.find(a => a.uuid === this.$route.params.uuid)

      if (this.conn && !Array.isArray(this.conn.jumpHosts)) {
        this.$set(this.conn, 'jumpHosts', [])
      }
    }
  }
}
</script>

<style lang="less" scoped>
.wrap  {
  .advanced-tab {
    overflow: auto;
    height: 610px;
    width: 100%;
    padding-right: 5px;
  }

  .jump-host-item {
    padding: 4px 0 8px;
    border-bottom: 1px solid fade(contrast(@main-color), 5%);
    margin-bottom: 6px;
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

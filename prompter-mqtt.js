/* ============================================================
   GalaMqtt — 极简 MQTT 3.1.1 over WebSocket 客户端（QoS 0）
   只服务于本项目「提词器同步」：
   主站(电脑) 把当前歌曲 / 播放位置 / 歌词句 发到公共 broker，
   iPad 提词器订阅同一主题即可跨设备同步，不需要自建服务器。

   API:
     const c = new GalaMqtt.Client(url, { keepalive, clientId, onOpen, onMessage(topic, text), onClose(reason) });
     c.subscribe(topic); c.publish(topic, text); c.close();
     const l = GalaMqtt.link({ urls:[...], clientId, onReady(c), onMessage(topic, text), onStatus(st) });
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GalaMqtt = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var enc = new TextEncoder();
  var dec = new TextDecoder();

  function mqttStr(s) {
    var b = enc.encode(String(s));
    var out = new Uint8Array(2 + b.length);
    out[0] = (b.length >> 8) & 255;
    out[1] = b.length & 255;
    out.set(b, 2);
    return out;
  }
  function concat(parts) {
    var n = 0, i, p = 0;
    for (i = 0; i < parts.length; i++) n += parts[i].length;
    var out = new Uint8Array(n);
    for (i = 0; i < parts.length; i++) { out.set(parts[i], p); p += parts[i].length; }
    return out;
  }
  function packet(typeByte, body) {
    var len = body.length, hdr = [typeByte];
    do {
      var d = len % 128;
      len = Math.floor(len / 128);
      if (len > 0) d |= 128;
      hdr.push(d);
    } while (len > 0);
    var out = new Uint8Array(hdr.length + body.length);
    out.set(hdr, 0);
    out.set(body, hdr.length);
    return out;
  }
  var EMPTY = new Uint8Array(0);

  /* ---------------- Client ---------------- */
  function Client(url, opts) {
    opts = opts || {};
    this.url = url;
    this.keepalive = opts.keepalive || 30;
    this.clientId = opts.clientId || ('gala_' + Math.random().toString(36).slice(2, 10));
    this.onOpen = opts.onOpen || function () {};
    this.onMessage = opts.onMessage || function () {};
    this.onClose = opts.onClose || function () {};
    this.ready = false;
    this.closed = false;
    this._notified = false;
    this._buf = new Uint8Array(0);
    this._subs = [];
    this._queue = [];
    this._pid = 1;
    this._lastRx = 0;
    this._pingTimer = 0;
    this._connTimer = 0;
    this._connect();
  }

  Client.prototype._connect = function () {
    var self = this;
    var ws;
    try {
      ws = new WebSocket(this.url, 'mqtt');
    } catch (e) {
      setTimeout(function () { self._fail('ctor'); }, 0);
      return;
    }
    this.ws = ws;
    try { ws.binaryType = 'arraybuffer'; } catch (e) {}

    ws.onopen = function () {
      try {
        ws.send(packet(0x10, concat([
          mqttStr('MQTT'),
          new Uint8Array([4, 0x02, (self.keepalive >> 8) & 255, self.keepalive & 255]),
          mqttStr(self.clientId)
        ])));
      } catch (e) { self._fail('send-connect'); return; }
      self._lastRx = Date.now();
      self._connTimer = setTimeout(function () {
        if (!self.ready) self._fail('connack-timeout');
      }, 8000);
    };

    ws.onmessage = function (ev) {
      var data = ev.data;
      if (!data) return;
      var chunk;
      if (data instanceof ArrayBuffer) chunk = new Uint8Array(data);
      else if (ArrayBuffer.isView(data)) chunk = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      else if (typeof data === 'string') chunk = enc.encode(data);
      else return;
      self._append(chunk);
    };

    // 有的环境（如 Node 内置 WebSocket）error 之后不一定再派发 close，这里直接按失败处理
    ws.onerror = function () { self._fail('ws-error'); };

    ws.onclose = function () {
      self._cleanup();
      if (self.closed) return;
      self._fail('ws-close');
    };
  };

  Client.prototype._cleanup = function () {
    clearTimeout(this._connTimer);
    clearInterval(this._pingTimer);
    this._connTimer = 0;
    this._pingTimer = 0;
  };

  // 连接失败 / 超时 / 被动断开：通知一次
  Client.prototype._fail = function (reason) {
    if (this.closed) return;
    this.closed = true;
    this.ready = false;
    this._cleanup();
    try { if (this.ws) this.ws.close(); } catch (e) {}
    if (!this._notified) {
      this._notified = true;
      this.onClose(reason);
    }
  };

  Client.prototype._send = function (bytes) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    try { this.ws.send(bytes); return true; } catch (e) { return false; }
  };

  Client.prototype._append = function (chunk) {
    var buf = new Uint8Array(this._buf.length + chunk.length);
    buf.set(this._buf, 0);
    buf.set(chunk, this._buf.length);
    this._buf = buf;
    this._drain();
  };

  Client.prototype._drain = function () {
    var buf = this._buf;
    while (buf.length >= 2) {
      // 解析剩余长度（变长编码）
      var mult = 1, len = 0, i = 1, b;
      var complete = false;
      do {
        if (i >= buf.length) return;          // 长度字段还没收全
        b = buf[i++];
        len += (b & 127) * mult;
        mult *= 128;
        if (mult > 128 * 128 * 128 * 128) { this._fail('bad-packet'); return; }
      } while (b & 128);
      if (buf.length < i + len) return;       // 包体还没收全
      complete = true;
      var type = buf[0];
      var body = buf.subarray(i, i + len);
      buf = buf.subarray(i + len);
      this._buf = buf;
      if (complete) this._handle(type, body);
      if (this.closed) return;
    }
  };

  Client.prototype._handle = function (type, body) {
    this._lastRx = Date.now();
    var kind = type & 0xF0;
    if (kind === 0x20) {                       // CONNACK
      if (body.length < 2) return;
      if (body[1] !== 0) { this._fail('connack-' + body[1]); return; }
      clearTimeout(this._connTimer);
      this.ready = true;
      var self = this;
      this._pingTimer = setInterval(function () {
        if (self.closed) return;
        if (Date.now() - self._lastRx > self.keepalive * 1800) { self._fail('ping-timeout'); return; }
        self._send(packet(0xC0, EMPTY));
      }, Math.max(1000, this.keepalive * 500));
      // 补发订阅
      var subs = this._subs.slice();
      for (var i = 0; i < subs.length; i++) this._sendSubscribe(subs[i]);
      // 补发排队消息
      var q = this._queue.splice(0, this._queue.length);
      for (var j = 0; j < q.length; j++) this._sendPublish(q[j].topic, q[j].payload);
      this.onOpen();
    } else if (kind === 0x30) {                // PUBLISH
      if (body.length < 2) return;
      var tlen = (body[0] << 8) | body[1];
      var topic = dec.decode(body.subarray(2, 2 + tlen));
      var off = 2 + tlen;
      var qos = (type >> 1) & 3;
      if (qos > 0) {
        var pid = (body[off] << 8) | body[off + 1];
        off += 2;
        if (qos === 1) this._send(packet(0x40, new Uint8Array([(pid >> 8) & 255, pid & 255])));
      }
      var payload = dec.decode(body.subarray(off));
      try { this.onMessage(topic, payload); } catch (e) {}
    }
    // SUBACK(0x90) / PINGRESP(0xD0) 等无需处理
  };

  Client.prototype._sendSubscribe = function (topic) {
    var pid = (this._pid = (this._pid % 65000) + 1);
    this._send(packet(0x82, concat([
      new Uint8Array([(pid >> 8) & 255, pid & 255]),
      mqttStr(topic),
      new Uint8Array([0])                      // QoS 0
    ])));
  };

  Client.prototype.subscribe = function (topic) {
    if (this._subs.indexOf(topic) === -1) this._subs.push(topic);
    if (this.ready) this._sendSubscribe(topic);
  };

  Client.prototype._sendPublish = function (topic, payload) {
    return this._send(packet(0x30, concat([mqttStr(topic), enc.encode(String(payload))])));
  };

  Client.prototype.publish = function (topic, payload) {
    if (this.ready && this._sendPublish(topic, payload)) return true;
    this._queue.push({ topic: topic, payload: payload });
    if (this._queue.length > 12) this._queue.shift();
    return false;
  };

  // 主动关闭：不触发 onClose
  Client.prototype.close = function () {
    if (this.closed) return;
    this.closed = true;
    this.ready = false;
    this._cleanup();
    try { if (this.ws && this.ws.readyState === 1) this.ws.send(packet(0xE0, EMPTY)); } catch (e) {}
    try { if (this.ws) this.ws.close(); } catch (e) {}
  };

  /* ---------------- link：多 broker 自动切换 + 断线重连 ---------------- */
  function link(opts) {
    var urls = (opts.urls || []).slice();
    var idx = 0, attempt = 0, cur = null, timer = 0, connectedAt = 0;
    var st = { state: 'connecting', url: urls[0] || '', index: 0 };

    function setStatus(state) {
      st.state = state;
      if (opts.onStatus) { try { opts.onStatus({ state: st.state, url: st.url, index: st.index, attempt: attempt }); } catch (e) {} }
    }
    function connect() {
      clearTimeout(timer); timer = 0;
      if (!urls.length) { setStatus('offline'); return; }
      var url = urls[idx % urls.length];
      st.url = url;
      st.index = idx % urls.length;
      setStatus(attempt === 0 ? 'connecting' : 'reconnecting');
      var handshaken = false;
      var c = new Client(url, {
        keepalive: opts.keepalive || 30,
        clientId: opts.clientId,
        onOpen: function () {
          if (cur !== c) return;
          handshaken = true;
          connectedAt = Date.now();
          attempt = 0;
          setStatus('online');
          if (opts.onReady) { try { opts.onReady(c); } catch (e) {} }
        },
        onMessage: function (topic, payload) {
          if (cur !== c) return;
          if (opts.onMessage) { try { opts.onMessage(topic, payload); } catch (e) {} }
        },
        onClose: function () {
          if (cur !== c) return;
          cur = null;
          var lived = connectedAt ? Date.now() - connectedAt : 0;
          // 没握手成功 / 刚连上就掉：换下一个 broker；稳定运行过则原 broker 重连
          if (!handshaken || lived < 8000) idx++;
          attempt++;
          var delay = Math.min(4000, 700 + attempt * 600);
          setStatus('reconnecting');
          timer = setTimeout(connect, delay);
        }
      });
      cur = c;
    }
    connect();
    return {
      status: function () { return { state: st.state, url: st.url, index: st.index, attempt: attempt }; },
      reconnect: function () {
        clearTimeout(timer);
        if (cur) { var c = cur; cur = null; c.close(); }
        attempt = 0; idx++; connect();
      },
      close: function () {
        clearTimeout(timer); timer = 0;
        if (cur) { var c = cur; cur = null; c.close(); }
        setStatus('offline');
      }
    };
  }

  return { Client: Client, link: link };
});

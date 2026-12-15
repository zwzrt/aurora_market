// 自定义背景插件：一个入口服务两个 slot，界面完全由插件自己画。
//   app.background → 在宿主的可见 iframe 里铺一张背景层；
//   app.settings   → 在设置页里画「选择图片 / 透明度 / 模糊」面板。
// 图片以 data URL 存进宿主提供的 storage（只存在本机）。
;(function () {
  var plugin = aurora.plugin
  var DEFAULT_IMAGES = {
    dark: 'assets/wallpaper.svg',
    light: 'assets/wallpaper-light.svg',
  }
  var DEFAULT_OPACITY = 0.22

  if (plugin.slot === 'app.background') {
    renderBackground()
  } else if (plugin.slot === 'app.settings') {
    renderSettings()
  }

  function clamp(value, low, high, fallback) {
    var number = Number(value)
    if (!isFinite(number)) return fallback
    return Math.min(high, Math.max(low, number))
  }

  // 宿主切换主题时会把当前的 --bg 推给插件，按它的亮度判断深浅，
  // 选对应的默认壁纸：深色壁纸铺在浅色主题里会整体发灰。
  function currentTheme() {
    var value = window.getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
    var hex = /^#([0-9a-f]{6})$/i.exec(value)
    if (hex) {
      var number = parseInt(hex[1], 16)
      var luma = 0.2126 * ((number >> 16) & 255) + 0.7152 * ((number >> 8) & 255) + 0.0722 * (number & 255)
      return luma > 128 ? 'light' : 'dark'
    }
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches
      ? 'light'
      : 'dark'
  }

  function defaultImage() {
    return plugin.baseUrl + DEFAULT_IMAGES[currentTheme()]
  }

  // 只放行图片类地址，避免存储里的脏数据把样式写坏。
  function imageUrl(value) {
    if (typeof value === 'string' && /^(data:image\/|https?:\/\/|aurora-plugin:\/\/)/i.test(value)) {
      return value
    }
    return defaultImage()
  }

  /* ───────────────────── 背景层 ───────────────────── */

  function renderBackground() {
    var layer = document.createElement('div')
    layer.style.cssText = [
      'position:fixed',
      'inset:0',
      'background-position:center',
      'background-size:cover',
      'background-repeat:no-repeat',
      'transition:filter .18s ease, transform .18s ease',
    ].join(';')
    document.body.appendChild(layer)

    // 界面本身是透明的（宿主为背景层让出底层），可读性由这层主题色遮罩负责：
    // 透明度越高遮罩越淡，100% 时壁纸完全露出。
    var mask = document.createElement('div')
    mask.style.cssText = [
      'position:fixed',
      'inset:0',
      'background:var(--bg, rgba(8, 8, 10, 0.82))',
      'transition:opacity .18s ease',
    ].join(';')
    document.body.appendChild(mask)

    var current = {}

    function paint(values) {
      current = values || current
      var opacity = clamp(current.opacity, 0, 1, DEFAULT_OPACITY)
      var blur = clamp(current.blur, 0, 40, 0)
      layer.style.backgroundImage = 'url("' + imageUrl(current.image) + '")'
      layer.style.filter = blur > 0 ? 'blur(' + blur + 'px)' : 'none'
      // 模糊会让边缘发虚，放大一圈把边补上。
      layer.style.transform = blur > 0 ? 'scale(1.06)' : 'none'
      mask.style.opacity = String(1 - opacity)
    }

    // 主题切换时宿主的桥接会先写入新的 CSS 变量，这里再重绘一次，
    // 让默认壁纸跟着换成深色 / 浅色版本。
    window.addEventListener('message', function (event) {
      var data = event.data
      if (!data || data.type !== 'theme') return
      paint(current)
    })

    // 先用默认壁纸铺上，读到用户的图再换，避免闪一下白底。
    paint({})
    aurora.storage
      .get()
      .then(paint)
      .catch(function (error) {
        aurora.log('读取背景设置失败', error)
      })
    // 设置面板改完，宿主会广播，这里跟着重绘。
    aurora.storage.onChange(paint)
  }

  /* ───────────────────── 设置面板 ───────────────────── */

  function renderSettings() {
    var values = { image: '', opacity: DEFAULT_OPACITY, blur: 0 }

    var wrap = document.createElement('div')
    wrap.style.cssText = 'display:flex;flex-direction:column;gap:10px;padding:12px;'

    var preview = document.createElement('div')
    preview.style.cssText = [
      'height:96px',
      'border:1px solid var(--border, rgba(255,255,255,.08))',
      'border-radius:8px',
      'background-position:center',
      'background-size:cover',
      'background-repeat:no-repeat',
    ].join(';')

    var actions = document.createElement('div')
    actions.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;'

    var pickButton = button('选择图片')
    var clearButton = button('清除')
    var hint = document.createElement('span')
    hint.textContent = '图片只保存在本机'
    hint.style.cssText = 'font-size:12px;color:var(--text-faint, #7d8188);'
    actions.appendChild(pickButton)
    actions.appendChild(clearButton)
    actions.appendChild(hint)

    // 滑杆本身是 0~100（百分比），存进 storage 的 opacity 是 0~1。
    var opacity = slider('透明度', 0, 100, 1, function (value) {
      return Math.round(value) + '%'
    })
    var blur = slider('模糊', 0, 40, 0, function (value) {
      return Math.round(value) + 'px'
    })

    var errorBox = document.createElement('div')
    errorBox.style.cssText = 'font-size:12px;color:var(--err, #ef6b6b);display:none;'

    var file = document.createElement('input')
    file.type = 'file'
    file.accept = 'image/*'
    file.style.display = 'none'

    wrap.appendChild(preview)
    wrap.appendChild(actions)
    wrap.appendChild(opacity.root)
    wrap.appendChild(blur.root)
    wrap.appendChild(errorBox)
    wrap.appendChild(file)
    document.body.appendChild(wrap)

    function showError(message) {
      errorBox.textContent = message
      errorBox.style.display = message ? 'block' : 'none'
    }

    function sync() {
      preview.style.backgroundImage = 'url("' + imageUrl(values.image) + '")'
      clearButton.disabled = !values.image
      clearButton.style.opacity = clearButton.disabled ? '0.5' : '1'
      opacity.set(values.opacity * 100)
      blur.set(values.blur)
    }

    function persist() {
      aurora.storage
        .set({ image: values.image, opacity: values.opacity, blur: values.blur })
        .then(function () {
          showError('')
        })
        .catch(function (error) {
          showError(String((error && error.message) || error))
        })
    }

    pickButton.addEventListener('click', function () {
      file.click()
    })

    clearButton.addEventListener('click', function () {
      values.image = ''
      sync()
      persist()
    })

    opacity.onInput = function (value) {
      values.opacity = value / 100
    }
    opacity.onCommit = persist

    blur.onInput = function (value) {
      values.blur = value
    }
    blur.onCommit = persist

    file.addEventListener('change', function () {
      var selected = file.files && file.files[0]
      if (!selected) return
      if (selected.size > 8 * 1024 * 1024) {
        showError('图片超过 8MB，请换一张小一点的')
        file.value = ''
        return
      }
      var reader = new FileReader()
      reader.onload = function () {
        values.image = String(reader.result || '')
        showError('')
        sync()
        persist()
      }
      reader.onerror = function () {
        showError('读取图片失败')
      }
      reader.readAsDataURL(selected)
      file.value = ''
    })

    aurora.storage
      .get()
      .then(function (stored) {
        values.image = typeof stored.image === 'string' ? stored.image : ''
        values.opacity = clamp(stored.opacity, 0, 1, DEFAULT_OPACITY)
        values.blur = clamp(stored.blur, 0, 40, 0)
        sync()
      })
      .catch(function (error) {
        showError(String((error && error.message) || error))
      })

    // 别处改了（例如另一个设置窗口），这里跟着刷新控件。
    aurora.storage.onChange(function (stored) {
      values.image = typeof stored.image === 'string' ? stored.image : values.image
      values.opacity = clamp(stored.opacity, 0, 1, DEFAULT_OPACITY)
      values.blur = clamp(stored.blur, 0, 40, 0)
      sync()
    })

    sync()
  }

  /** 与软件里 ghost-button 同一种观感的小按钮。 */
  function button(label) {
    var node = document.createElement('button')
    node.type = 'button'
    node.textContent = label
    node.style.cssText = [
      'padding:5px 10px',
      'border:1px solid var(--border-strong, rgba(255,255,255,.14))',
      'border-radius:6px',
      'background:var(--bg-input, #0f1013)',
      'color:var(--text, #e7e8ea)',
      'font:inherit',
      'cursor:pointer',
    ].join(';')
    return node
  }

  /** 一行「标签 + 滑杆 + 数值」，读写在 onInput / onCommit 里。 */
  function slider(label, min, max, step, format) {
    var root = document.createElement('label')
    root.style.cssText =
      'display:flex;align-items:center;gap:10px;font-size:12px;color:var(--text-dim, #a4a6ac);'

    var name = document.createElement('span')
    name.textContent = label
    name.style.cssText = 'width:48px;flex:none;'

    var input = document.createElement('input')
    input.type = 'range'
    input.min = String(min)
    input.max = String(max)
    input.step = String(step)
    input.style.cssText = 'flex:1;min-width:0;accent-color:var(--accent, #7aa2ff);'

    var value = document.createElement('span')
    value.style.cssText =
      'width:44px;flex:none;text-align:right;font-family:var(--mono, monospace);color:var(--text-faint, #7d8188);'

    var api = {
      root: root,
      onInput: null,
      onCommit: null,
      set: function (next) {
        input.value = String(next)
        value.textContent = format(next)
      },
    }

    input.addEventListener('input', function () {
      var current = Number(input.value)
      value.textContent = format(current)
      if (api.onInput) api.onInput(current)
    })
    input.addEventListener('change', function () {
      if (api.onCommit) api.onCommit()
    })

    root.appendChild(name)
    root.appendChild(input)
    root.appendChild(value)
    return api
  }
})()

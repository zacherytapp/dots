-- Loaded only by the installer, with the interactive auto-install hooks disabled.
local function options(name)
  local plugin = assert(require("lazy.core.config").plugins[name], name)
  return require("lazy.core.plugin").values(plugin, "opts", false)
end

local function wanted(name)
  local names = vim.deepcopy(options(name).ensure_installed)
  assert(#names > 0, "empty ensure_installed for " .. name)
  table.sort(names)
  return vim.fn.uniq(names)
end

local function mason(install, fail)
  require("lazy").load({ plugins = { "mason.nvim" } })
  local registry = require("mason-registry")
  local names = wanted("mason.nvim")
  local pending = {}
  local function check(name)
    local pkg = registry.get_package(name)
    assert(pkg:is_installed(), "missing package")
    local receipt = assert(pkg:get_receipt():or_else(nil), "missing receipt")
    for bin in pairs(receipt:get_links().bin) do
      assert(vim.fn.executable(vim.fn.stdpath("data") .. "/mason/bin/" .. bin) == 1, "missing executable " .. bin)
    end
  end

  -- A complete installation needs no network, even with a stale registry.
  local missing = vim.tbl_filter(function(name)
    return not registry.is_installed(name) or not pcall(check, name)
  end, names)
  if install and #missing > 0 then
    local refreshed
    registry.refresh(function(ok)
      refreshed = ok
    end)
    if not vim.wait(60000, function()
      return refreshed ~= nil
    end) then
      fail("Mason registry", "timeout")
    elseif not refreshed then
      fail("Mason registry", "refresh failed")
    end

    for _, name in ipairs(missing) do
      pending[name] = true
      local ok, err = pcall(function()
        registry.get_package(name):install({}, function(success, result)
          pending[name] = nil
          if not success then
            fail("Mason " .. name, vim.inspect(result))
          end
        end)
      end)
      if not ok then
        pending[name] = nil
        fail("Mason " .. name, err)
      end
    end
    vim.wait(900000, function()
      return next(pending) == nil
    end)
  end
  for _, name in ipairs(missing) do
    local ok, err = pcall(check, name)
    if not ok or pending[name] then
      fail("Mason " .. name, pending[name] and "timeout" or err)
    end
  end
  print("Checked Mason packages", #names)
end

local function parsers(install, fail)
  local ts = require("nvim-treesitter")
  local names = wanted("nvim-treesitter")
  local dir = require("nvim-treesitter.config").get_install_dir("parser")
  local function available(lang)
    local path = dir .. "/" .. lang .. ".so"
    return vim.fn.filereadable(path) == 1 and vim.treesitter.language.add(lang, { path = path })
  end
  if install then
    local missing = vim.tbl_filter(function(lang)
      local ok, loaded = pcall(available, lang)
      return not (ok and loaded)
    end, names)
    if #missing > 0 then
      local ok, result = pcall(function()
        return ts.install(missing, { force = true, max_jobs = 4 }):wait(600000)
      end)
      if not ok or not result then
        fail("Tree-sitter", ok and "installation failed" or result)
      end
    end
  end
  for _, lang in ipairs(names) do
    local ok, loaded = pcall(available, lang)
    if not ok or not loaded then
      fail("parser " .. lang, ok and "missing or unloadable" or loaded)
    end
  end
  print("Checked Tree-sitter parsers", #names)
end

local function servers(fail)
  require("lazy").load({ plugins = { "nvim-lspconfig" } })
  local enabled = require("util.lsp_enable").enabled
  local count = 0
  for name, server in pairs(options("nvim-lspconfig").servers) do
    if server.enabled ~= false then
      count = count + 1
      if not enabled[name] then
        fail("LSP " .. name, "command unavailable")
      end
    end
  end
  assert(count > 0, "no configured servers")
  print("Checked language servers", count)
end

return function(install)
  local errors = {}
  local function fail(name, reason)
    errors[name] = errors[name] or tostring(reason)
  end
  mason(install, fail)
  parsers(install, fail)
  servers(fail)
  -- Loading lspconfig also starts blink.cmp’s asynchronous matcher setup.
  if install and package.loaded["blink.cmp"] then
    if not vim.wait(60000, function()
      return package.loaded["blink.cmp.completion"] ~= nil
    end) then
      fail("blink.cmp", "matcher setup timeout")
    end
  end
  local names = vim.tbl_keys(errors)
  table.sort(names)
  for _, name in ipairs(names) do
    io.stderr:write(name .. ": " .. errors[name] .. "\n")
  end
  if #names == 0 then
    vim.cmd("qa!")
  end
end

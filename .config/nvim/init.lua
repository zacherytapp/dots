-- Bootstrap lazy.nvim
local lazypath = vim.fn.stdpath("data") .. "/lazy/lazy.nvim"
if not (vim.uv or vim.loop).fs_stat(lazypath) then
  assert(not vim.g.dots_provision, "missing pinned lazy.nvim")
  local lazyrepo = "https://github.com/folke/lazy.nvim.git"
  local out = vim.fn.system({ "git", "clone", "--filter=blob:none", "--branch=stable", lazyrepo, lazypath })
  if vim.v.shell_error ~= 0 then
    vim.api.nvim_echo({
      { "Failed to clone lazy.nvim:\n", "ErrorMsg" },
      { out, "WarningMsg" },
      { "\nPress any key to exit..." },
    }, true, {})
    vim.fn.getchar()
    os.exit(1)
  end
end
vim.opt.rtp:prepend(lazypath)

-- Mason's binaries on PATH without loading mason.nvim, so LSP servers,
-- formatters and linters it installed resolve before it loads (on VeryLazy)
vim.env.PATH = vim.fn.stdpath("data") .. "/mason/bin:" .. vim.env.PATH

local python_host = vim.fn.expand("~/.pyenv/versions/neovim/bin/python")
if vim.fn.filereadable(python_host) == 1 then
  vim.g.python3_host_prog = python_host
end

vim.g.mapleader = " "
vim.g.maplocalleader = "\\"
-- Format on save (toggle: <leader>uf buffer, <leader>uF global)
vim.g.autoformat = true

-- Options and filetypes load before plugins so plugin setup sees the final values
require("config.options")
require("config.filetypes")

require("lazy").setup({
  spec = {
    { import = "plugins" },
    -- One file per language: parsers, LSP servers, formatters, linters, DAP, tests
    { import = "plugins.lang" },
  },
  defaults = { version = false },
  install = {
    missing = not vim.g.dots_provision or vim.g.dots_provision == "restore",
    colorscheme = { "gruvbox-material", "habamax" },
  },
  -- no background `git fetch` of every plugin; check with :Lazy check
  checker = { enabled = false },
  change_detection = { notify = false },
  rocks = { enabled = false }, -- no plugin here needs luarocks
  ui = { border = "rounded" },
  performance = {
    rtp = {
      disabled_plugins = { "gzip", "tarPlugin", "tohtml", "tutor", "zipPlugin" },
    },
  },
})

require("config.autocmds")
require("config.keymaps")
vim.cmd.colorscheme("gruvbox-material")

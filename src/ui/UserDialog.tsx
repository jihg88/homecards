// 用户管理：牌库公用，个人学习状态独立
import { useState } from 'react'
import type { UserInfo } from '../storage/users'
import { useDialog } from './Dialogs'

interface Props {
  users: UserInfo[]
  currentId: string
  onSwitch: (id: string) => void
  onAdd: (name: string) => void
  onRename: (id: string, name: string) => void
  onDelete: (id: string) => void
  onClose: () => void
}

export default function UserDialog({ users, currentId, onSwitch, onAdd, onRename, onDelete, onClose }: Props) {
  const dialog = useDialog()
  const [newName, setNewName] = useState('')

  const add = async () => {
    const name = newName.trim() || (await dialog.prompt('新用户名称'))
    if (!name?.trim()) return
    onAdd(name.trim())
    setNewName('')
  }

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal" style={{ width: 460 }}>
        <div className="modal-head">
          <span>👤 用户切换</span>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          <p className="hint" style={{ marginTop: 0 }}>
            牌库内容（卡片、分区、图片）所有人共用；收藏、背诵牌组、复习进度和学习记录各自独立。
          </p>
          <div className="filter-list">
            {users.map((u) => (
              <div className={`filter-item ${u.id === currentId ? 'active' : ''}`} key={u.id}>
                <button
                  className="btn sm"
                  onClick={() => { if (u.id !== currentId) onSwitch(u.id) }}
                  disabled={u.id === currentId}
                >
                  {u.id === currentId ? '当前' : '切换'}
                </button>
                <span style={{ marginLeft: 8 }}>{u.name}</span>
                <div className="spacer" />
                <button className="icon-btn" title="重命名" onClick={async () => {
                  const name = await dialog.prompt('用户新名称', u.name)
                  if (name?.trim()) onRename(u.id, name.trim())
                }}>✎</button>
                {users.length > 1 && (
                  <button className="icon-btn" title="删除用户（个人状态移入回收目录）" onClick={async () => {
                    const ok = await dialog.confirm(`删除用户「${u.name}」？其个人学习状态会移入 users/_trash 保留，不会直接销毁。`, '删除用户')
                    if (ok) onDelete(u.id)
                  }}>🗑</button>
                )}
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') add() }}
              placeholder="新用户名称，如：孩子 / 爸爸"
              style={{ flex: 1, padding: 8, border: '1px solid var(--border)', borderRadius: 6 }}
            />
            <button className="btn primary" onClick={add}>＋ 新增用户</button>
          </div>
        </div>
        <div className="modal-foot">
          <div className="spacer" />
          <button className="btn" onClick={onClose}>关闭</button>
        </div>
      </div>
    </div>
  )
}

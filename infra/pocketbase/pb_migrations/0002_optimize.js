/// <reference path="../pb_data/types.d.ts" />

// 优化批次迁移（增量、向后兼容）：
// - shows 增加状态/评分/备注/起止日期/下一集信息/TMDB 缓存/总集数
// - shows/progress/pending_records 增加 owner（普通用户认证预留，旧数据 owner 为空）
// - 尝试放宽 API 规则：已登录普通用户只能访问 owner 为自己或未归属的旧数据；
//   超级管理员仍绕过规则。规则语法失败时保持原 null 规则，避免迁移中断。

migrate(
  (app) => {
    const addFields = (collectionName, fields) => {
      const c = app.findCollectionByNameOrId(collectionName)
      for (const f of fields) {
        if (!c.fields.getByName(f.name)) c.fields.add(new Field(f))
      }
      app.save(c)
      return c
    }

    addFields('shows', [
      { name: 'status', type: 'select', maxSelect: 1, values: ['want', 'watching', 'completed', 'dropped'] },
      { name: 'rating', type: 'number', min: 0, max: 5 },
      { name: 'notes', type: 'text', max: 2000 },
      { name: 'started_at', type: 'date' },
      { name: 'finished_at', type: 'date' },
      { name: 'total_episodes', type: 'number' },
      { name: 'next_episode_air_date', type: 'text', max: 20 },
      { name: 'next_episode_name', type: 'text', max: 300 },
      { name: 'next_episode_season', type: 'number' },
      { name: 'next_episode_number', type: 'number' },
      { name: 'tmdb_cache', type: 'json' },
      { name: 'metadata_updated_at', type: 'date' },
    ])

    // 普通用户集合：PocketBase 新装通常已有 users；没有才创建 auth 集合。
    let users = null
    try {
      users = app.findCollectionByNameOrId('users')
    } catch {
      try {
        users = new Collection({
          type: 'auth',
          name: 'users',
          listRule: 'id = @request.auth.id',
          viewRule: 'id = @request.auth.id',
          createRule: '',
          updateRule: 'id = @request.auth.id',
          deleteRule: 'id = @request.auth.id',
          fields: [
            { name: 'name', type: 'text', max: 100 },
            { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
            { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
          ],
          passwordAuth: { enabled: true, identityFields: ['email'] },
        })
        app.save(users)
      } catch (err) {
        console.error('users 集合创建失败，跳过普通用户 owner 字段：', err)
        users = null
      }
    }

    if (users) {
      const ownerField = {
        name: 'owner',
        type: 'relation',
        collectionId: users.id,
        maxSelect: 1,
        cascadeDelete: false,
      }
      for (const name of ['shows', 'progress', 'pending_records']) {
        try {
          const c = addFields(name, [ownerField])
          const rule = '@request.auth.id != "" && (owner = "" || owner = @request.auth.id)'
          c.listRule = rule
          c.viewRule = rule
          c.createRule = '@request.auth.id != ""'
          c.updateRule = rule
          c.deleteRule = rule
          app.save(c)
        } catch (err) {
          console.error(name + ' owner/规则更新失败，保持原规则：', err)
        }
      }
    }
  },
  (app) => {
    // 回滚只移除新增字段，不动原有数据集合。
    const remove = (collectionName, names) => {
      try {
        const c = app.findCollectionByNameOrId(collectionName)
        for (const n of names) {
          const f = c.fields.getByName(n)
          if (f) c.fields.removeById(f.id)
        }
        app.save(c)
      } catch {
        /* 不存在则跳过 */
      }
    }
    remove('shows', [
      'status', 'rating', 'notes', 'started_at', 'finished_at', 'total_episodes',
      'next_episode_air_date', 'next_episode_name', 'next_episode_season',
      'next_episode_number', 'tmdb_cache', 'metadata_updated_at', 'owner',
    ])
    remove('progress', ['owner'])
    remove('pending_records', ['owner'])
  },
)

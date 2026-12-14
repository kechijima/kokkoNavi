export default defineNuxtRouteMiddleware((to) => {
  if (import.meta.server) return

  // LIFFページ・検索ページ・コンテンツ公開ページは認証不要
  // （LINEユーザーや一般の閲覧者が直接アクセスするため）
  if (to.path.startsWith('/liff') || to.path.startsWith('/search') || to.path.startsWith('/p/')) return

  const { user, loading } = useAuth()

  if (loading.value) return

  if (!user.value && to.path !== '/login') {
    return navigateTo('/login')
  }

  if (user.value && to.path === '/login') {
    return navigateTo('/')
  }
})

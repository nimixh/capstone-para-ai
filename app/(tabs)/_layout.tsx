import { Tabs } from 'expo-router'
import { StyleSheet } from 'react-native'
import { Icon, ParaMark } from '../../src/dashboard/icons'
import { colors } from '../../src/dashboard/theme'

export default function TabsLayout() {
  return (
    <Tabs
      initialRouteName="index"
      screenOptions={{
        headerShown: false,
        tabBarStyle: styles.tabBar,
        tabBarActiveTintColor: colors.orange,
        tabBarInactiveTintColor: colors.textFaint,
        tabBarLabelStyle: styles.tabLabel,
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: 'Para', tabBarIcon: ({ color, focused }) => <ParaMark size={24} color={focused ? colors.orange : colors.cardAlt} inverse={color} /> }}
      />
      <Tabs.Screen
        name="food"
        options={{ title: 'Food', tabBarIcon: ({ color }) => <Icon name="nutrition" color={color} size={22} /> }}
      />
      <Tabs.Screen
        name="exercise"
        options={{ title: 'Move', tabBarIcon: ({ color }) => <Icon name="barbell" color={color} size={22} /> }}
      />
      <Tabs.Screen
        name="wellbeing"
        options={{ title: 'Body', tabBarIcon: ({ color }) => <Icon name="moon" color={color} size={22} /> }}
      />
    </Tabs>
  )
}

const styles = StyleSheet.create({
  tabBar: {
    backgroundColor: colors.card,
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    height: 84,
    paddingTop: 6,
  },
  tabLabel: { fontSize: 11, fontWeight: '600' },
})
